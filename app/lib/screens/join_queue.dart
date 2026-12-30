import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../patient/booking.dart';
import '../patient/data.dart';
import '../patient/queue_today.dart';
import '../patient/week_times.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'book_doctor.dart' show GoodToKnow;

/// Days shown in the row; the calendar has the rest.
const _days = 7;

/// Seeing a doctor in the outpatient queue, on a page of its own (a phone).
class JoinQueueScreen extends StatefulWidget {
  const JoinQueueScreen({super.key, required this.store, this.unit, this.phoneTexts = true});
  final PatientStore store;

  /// The unit a link asks for (/queue?unit=).
  final String? unit;

  /// Whether this patient has a phone number to be texted on.
  final bool phoneTexts;

  @override
  State<JoinQueueScreen> createState() => _JoinQueueScreenState();
}

class _JoinQueueScreenState extends State<JoinQueueScreen> {
  final sessions = QueueSessions();

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_read);
    _read();
  }

  void _read() {
    if (widget.store.state case DataReady(:final data)) unawaited(sessions.read(widget.store.api, queueUnits(data)));
  }

  @override
  void dispose() {
    widget.store.removeListener(_read);
    sessions.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => CarePage(
    top: CareTop(
      tr('See a doctor'),
      back: tr('Back'),
      onBack: () => context.canPop() ? context.pop() : context.go('/find-care'),
    ),
    child: ListenableBuilder(
      listenable: widget.store,
      builder: (context, _) => switch (widget.store.state) {
        DataLoading() => Center(child: CareLoading(tr('Loading sessions'))),
        DataFailed(:final message) => _Cards([
          CareEmpty(
            icon: 'alert',
            title: tr('The sessions could not be read'),
            line: message,
            action: tr('Try again'),
            onAction: () => unawaited(widget.store.reload()),
          ),
        ]),
        DataReady(:final data) => JoinQueue(
          data: data,
          store: widget.store,
          sessions: sessions,
          unit: widget.unit,
          phoneTexts: widget.phoneTexts,
        ),
      },
    ),
  );
}

class _Cards extends StatelessWidget {
  const _Cards(this.children);
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final side = context.isTablet ? 28.0 : 16.0;
    return ListView(
      padding: EdgeInsets.fromLTRB(side, 4, side, 24),
      children: [
        for (final (i, child) in children.indexed) ...[
          if (i > 0) const SizedBox(height: 14),
          Rise(index: i, child: child),
        ],
      ],
    );
  }
}

/// A place in a session, not a time with a named doctor (FR-BKG-09,
/// FR-BKG-11): the patient chooses a day and a part of it, the server gives
/// the next place, and the ticket shows when to arrive
/// (web/src/patient/JoinQueue.tsx). On a tablet it stands beside Find care's list.
class JoinQueue extends StatefulWidget {
  const JoinQueue({
    super.key,
    required this.data,
    required this.store,
    required this.sessions,
    this.unit,
    this.phoneTexts = true,
  });
  final PatientData data;
  final PatientStore store;
  final QueueSessions sessions;
  final String? unit;
  final bool phoneTexts;

  @override
  State<JoinQueue> createState() => _JoinQueueState();
}

class _JoinQueueState extends State<JoinQueue> {
  late String? unitId = widget.unit;

  /// The day somebody chose, rather than the one put forward.
  String? picked;
  String? chosen;
  bool busy = false;
  String? failure;

  Future<void> take(QueueSession session) async {
    if (busy) return;
    setState(() {
      busy = true;
      failure = null;
    });
    final asked = await askForPlace(widget.store.api, session.id);
    if (!mounted) return;
    setState(() => busy = false);
    switch (asked) {
      case Made(:final visit):
        widget.store.put(visit);
        unawaited(widget.store.reload(quiet: true));
        context.go('/visits/${visit.id}');
      case Refused(:final why):
        _refused(tr('{0} No place was taken.', [why]));
      case Unsent(:final why, :final outcomeUnknown, :final passing):
        _refused(
          outcomeUnknown
              ? tr('{0} Look in My visits before you try again, so you do not take two places.', [why])
              : tr('{0} No place was taken.{1}', [why, passing ? tr(' Your choice is kept.') : '']),
        );
      case Gone():
        _refused(tr('No place was taken.'));
    }
  }

  /// The places left may be why it was refused, so they are read again.
  void _refused(String why) {
    setState(() => failure = why);
    unawaited(widget.sessions.read(widget.store.api, queueUnits(widget.data)));
  }

  static String _upper(String text) => text[0].toUpperCase() + text.substring(1);
  static String _left(int n) => tr('{0} {1} left', [n, n == 1 ? tr('place') : tr('places')]);

  Widget get _how => CarePoints(
    title: tr('How it works'),
    points: [
      (icon: null, title: tr('Take a place in a session, today or on another day.'), line: null),
      (
        icon: null,
        title: widget.phoneTexts
            ? tr('Come at your arrival time. We text you if the queue moves.')
            : tr('Come at your arrival time. Your ticket shows if the queue moves.'),
        line: null,
      ),
      (icon: null, title: tr('Check in at the desk, and a doctor sees you in turn.'), line: null),
    ],
  );

  /// Nothing to take a place in: why, and what else there is.
  Widget _nothing(AppointmentType? type, String tag, String title, String line) => _Cards([
    CareStatement(
      standing: Standing.off,
      eyebrow: tag,
      title: title,
      facts: [Text(line, style: Words.body(context.look.detail))],
      actions: [
        // Beside the list, the specialists are already in view.
        if (!context.isTablet && widget.data.bookable.isNotEmpty)
          Expanded(child: CarePill(tr('Book a specialist'), onTap: () => context.go('/find-care'))),
      ],
    ),
    CareCards(
      children: [
        _how,
        GoodToKnow(type: type),
      ],
    ),
  ]);

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.sessions,
    builder: (context, _) {
      final units = queueUnits(widget.data);
      final every = widget.sessions.found;
      // The unit is only a question when more than one has published sessions.
      final open = [
        for (final u in units)
          if ((every ?? const []).any((s) => s.clinicId == u.id)) u,
      ];
      final soonest = nextPlaces(every ?? const [])?.clinicId;
      Clinic? at(String? id) => open.where((u) => u.id == id).firstOrNull;
      final unit = at(unitId) ?? at(soonest) ?? open.firstOrNull ?? units.firstOrNull;
      final type = unit == null
          ? null
          : widget.data.types.where((t) => t.serviceLine == 'GENERAL' && t.offeredAt(unit.id)).firstOrNull;
      if (unit == null) {
        return _nothing(
          null,
          tr('Not offered here'),
          tr('No unit runs a queue'),
          tr('Choose a specialist and a time instead.'),
        );
      }
      if (every == null) {
        return widget.sessions.failed
            ? _Cards([
                CareEmpty(
                  icon: 'alert',
                  title: tr('The sessions could not be read'),
                  line: tr('Check your connection.'),
                  action: tr('Try again'),
                  onAction: () => unawaited(widget.sessions.read(widget.store.api, units)),
                ),
              ])
            : Center(child: CareLoading(tr('Loading sessions')));
      }

      final here = every.where((s) => s.clinicId == unit.id).toList();
      final next = nextPlaces(here);
      final days = {for (final s in here) s.date}.toList()..sort();
      if (days.isEmpty) {
        return _nothing(
          type,
          tr('Nothing published'),
          tr('No sessions yet'),
          tr('New sessions show here as soon as they are published. The desk can also add you when you arrive.'),
        );
      }
      if (next == null) {
        return _nothing(
          type,
          tr('No places left'),
          tr('Every session is full'),
          tr('Look again later, or ask the desk about new sessions.'),
        );
      }

      final day = picked ?? next.date;
      final onDay = here.where((s) => s.date == day).toList()..sort((a, b) => a.start.compareTo(b.start));
      // A session that filled up while it was being chosen is no longer a
      // choice, and a day with a single session has nothing to choose.
      final session = onDay.where((s) => s.remaining > 0 && (s.id == chosen || onDay.length == 1)).firstOrNull;
      final shown = session ?? nextPlaces(onDay) ?? next;
      final today = ClinicClock.isoDate(DateTime.now());
      final row = days.take(_days).contains(day)
          ? days.take(_days).toList()
          : [day, ...days.where((d) => d != day)].take(_days).toList();
      const inner = 18.0;
      return Column(
        children: [
          Expanded(
            child: _Cards([
              CareStatement(
                compact: true,
                eyebrow: shown.date == today || picked != null
                    ? tr('Next places')
                    : days.contains(today)
                    ? tr('Today is full')
                    : tr('No more places today'),
                title: '${_upper(dayWord(shown.day))}, ${shown.partWord}',
                face: context.isTablet
                    ? CareFace(icon: 'users', size: 84, fill: onStatement.withValues(alpha: .16), ink: onStatement)
                    : null,
                facts: [
                  Text(unit.name, style: Words.name(onStatement)),
                  const SizedBox(height: 4),
                  Text(
                    tr('{0} to {1} · {2}', [shown.start, shown.end, _left(shown.remaining)]),
                    style: Words.detail(quietOnStatement),
                  ),
                ],
              ),
              CareCard(
                padding: const EdgeInsets.all(inner),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (open.length > 1) ...[
                      CareSlide(
                        bleed: inner,
                        children: [
                          for (final u in open)
                            CareChoice(
                              u.name,
                              on: u == unit,
                              onTap: () => setState(() {
                                unitId = u.id;
                                picked = chosen = failure = null;
                              }),
                            ),
                        ],
                      ),
                      const SizedBox(height: 12),
                    ],
                    CareAsk(
                      tr('Day'),
                      buttons: [
                        CareIconButton(
                          'calendar',
                          label: tr('Pick a date'),
                          size: 44,
                          iconSize: 18,
                          onTap: () async {
                            final date = await pickCareDate(
                              context,
                              title: tr('Pick a date'),
                              value: day,
                              first: days.first,
                              last: days.last,
                              open: days.contains,
                            );
                            if (date != null && mounted) _pickDay(date);
                          },
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    CareDays(
                      bleed: inner,
                      chosen: day,
                      onPick: _pickDay,
                      days: [
                        for (final date in row)
                          () {
                            final places = here.where((s) => s.date == date).fold(0, (n, s) => n + s.remaining);
                            return (
                              date: date,
                              open: places > 0,
                              checking: false,
                              says: places > 0 ? '$places ${places == 1 ? tr('place') : tr('places')}' : tr('Full'),
                            );
                          }(),
                      ],
                    ),
                    const SizedBox(height: 16),
                    CareAsk(tr('Part of the day')),
                    const SizedBox(height: 8),
                    for (final (i, s) in onDay.indexed) ...[
                      if (i > 0) const SizedBox(height: 10),
                      SessionOption(
                        session: s,
                        on: s == session,
                        onTap: () => setState(() {
                          picked = s.date;
                          chosen = s.id;
                          failure = null;
                        }),
                      ),
                    ],
                    if (onDay.isEmpty)
                      Row(
                        children: [
                          AtriaIcon('calendar', size: 17, color: context.look.detail),
                          const SizedBox(width: 9),
                          Expanded(
                            child: Text(
                              tr('No session is published for this day. Choose another day.'),
                              style: Words.detail(context.look.detail),
                            ),
                          ),
                        ],
                      ),
                  ],
                ),
              ),
              CareCards(
                children: [
                  _how,
                  GoodToKnow(type: type),
                ],
              ),
            ]),
          ),
          CareDock(
            ask: tr('Choose a part of the day'),
            line: session == null ? null : tr('Place {0}', [session.issued + 1]),
            sub: session == null
                ? null
                : tr('{0}, {1} to {2}', [_upper(dayWord(session.day)), session.start, session.end]),
            action: tr('Take a place'),
            busyAction: tr('Taking a place'),
            busy: busy,
            failure: failure,
            onAction: () => unawaited(take(session!)),
          ),
        ],
      );
    },
  );

  void _pickDay(String date) => setState(() {
    picked = date;
    chosen = failure = null;
  });
}

/// A session is a part of a day, each its own card to press.
class SessionOption extends StatelessWidget {
  const SessionOption({super.key, required this.session, required this.on, required this.onTap});
  final QueueSession session;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final open = session.remaining > 0;
    final left = tr('{0} {1} left', [session.remaining, session.remaining == 1 ? tr('place') : tr('places')]);
    final part = _JoinQueueState._upper(session.partWord);
    final hours = tr('{0} to {1}', [session.start, session.end]);
    return CareOption(
      on: on,
      onTap: open ? onTap : null,
      label: '$part, $hours, ${open ? left : tr('full')}',
      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
      child: (ink, quiet) => Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(part, style: Words.name(ink)),
                Text(hours, style: Words.detail(quiet)),
              ],
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              open ? left : tr('Full'),
              textAlign: TextAlign.end,
              style: Words.detail(on ? ink : (open ? look.good : look.detail), weight: 700),
            ),
          ),
        ],
      ),
    );
  }
}
