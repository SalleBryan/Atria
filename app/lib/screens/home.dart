import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show OverflowBoxFit;
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/answers.dart';
import '../patient/calendar.dart';
import '../patient/care_search.dart';
import '../patient/data.dart';
import '../patient/queue_today.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/loading.dart';
import '../ui/search.dart';
import '../ui/widgets.dart' show Rise;

/// Home: the next visit, the ways to get care, and what else is coming up
/// (FR-VIS-01), as web/src/patient/PatientHome.tsx has it on a phone.
///
/// Each thing is said once. The reference, cancelling and the unit's hours are
/// on the visit; past visits are in My visits; reminders are in Account.
///
/// Two things keep their place at the top: a visit whose time no longer works
/// (FR-STF-10), and the queue to see a doctor today (FR-BKG-09). One card is
/// strong at a time: the next visit, in blue, unless a visit needs a new time.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.store});
  final PatientStore store;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

/// Visits listed before the rest are left to My visits.
const _rows = 4;

/// Faces in "Free today" before the rest are left to Find care.
const _faces = 10;

class _HomeScreenState extends State<HomeScreen> {
  final query = TextEditingController();
  final today = _Today();

  @override
  void initState() {
    super.initState();
    widget.store.addListener(_read);
    _read();
  }

  /// What today still holds is asked for each time the visits are read.
  void _read() {
    if (widget.store.state case DataReady(:final data)) unawaited(today.read(widget.store.api, data));
  }

  @override
  void dispose() {
    widget.store.removeListener(_read);
    today.dispose();
    query.dispose();
    super.dispose();
  }

  void search(String words) {
    final q = words.trim();
    context.go(q.isEmpty ? '/find-care' : '/find-care?q=${Uri.encodeQueryComponent(q)}');
  }

  List<SuggestionGroup> suggestions(PatientData? data) {
    if (data == null) return const [];
    void go(String name, String value) => context.go('/find-care?$name=${Uri.encodeQueryComponent(value)}');
    return careSuggestions(
      data.bookable,
      data.clinics,
      careChoices(data.bookable, data.clinics),
      clinician: (id) => go('clinician', id),
      specialty: (name) => go('specialty', name),
      clinic: (id) => go('clinic', id),
      language: (code) => go('language', code),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tablet = context.isTablet;
    return ListenableBuilder(
      listenable: Listenable.merge([widget.store, today]),
      builder: (context, _) {
        final state = widget.store.state;
        final data = state is DataReady ? state.data : null;
        final side = tablet ? 28.0 : 16.0;
        return RefreshIndicator(
          color: context.look.next,
          onRefresh: widget.store.reload,
          child: ListView(
            padding: EdgeInsets.fromLTRB(side, tablet ? 16 : 0, side, tablet ? 40 : 120),
            children: [
              if (tablet)
                SearchSuggest(
                  controller: query,
                  groups: suggestions(data),
                  placeholder: tr('Search clinicians or specialties'),
                  height: 56,
                  onSubmit: search,
                )
              else
                CareBar(
                  actions: [
                    CareIconButton(
                      'search',
                      label: tr('Search clinicians or specialties'),
                      onTap: () => context.go('/find-care'),
                    ),
                  ],
                ),
              const SizedBox(height: 14),
              ...switch (state) {
                DataFailed(:final message) => [
                  CareEmpty(
                    icon: 'alert',
                    title: tr('Your visits could not be read'),
                    line: message,
                    action: tr('Try again'),
                    onAction: () => unawaited(widget.store.reload()),
                  ),
                ],
                DataLoading() => [LoadingPane(label: tr('Loading your visits'), height: 420)],
                DataReady(:final data) => _content(context, data, tablet),
              },
            ],
          ),
        );
      },
    );
  }

  List<Widget> _content(BuildContext context, PatientData data, bool tablet) {
    final ahead = upcoming(data.appointments);
    final needTime = needingNewTime(data.appointments);
    // The statement is the next visit, but not one whose time no longer works, asked about above it.
    final next = ahead.where((a) => a.state != 'DISRUPTED').firstOrNull;
    // A visit the hospital called off stays in view until its day has gone.
    final calledOff = data.appointments.where(
      (a) => a.state == 'CLINIC_CANCELLED' && a.startAt.isAfter(DateTime.now()),
    );
    final others = [...ahead.where((a) => a != next && a.state != 'DISRUPTED'), ...calledOff]
      ..sort((a, b) => a.startAt.compareTo(b.startAt));
    // Book again suggests the clinician last seen, or else the one booked next:
    // never one whose visit was cancelled, nor one who takes no bookings.
    final again = [...past(data.appointments), ?next]
        .where((a) => !a.state.endsWith('CANCELLED') && a.state != 'DISRUPTED')
        .map((a) => data.bookable.where((c) => c.id == a.clinicianId).firstOrNull)
        .nonNulls
        .firstOrNull;

    final units = queueUnits(data);
    final queue = queueWords(data, units, today.sessions, failed: today.sessionsFailed);
    final first = today.open.firstOrNull;
    final services = [
      if (units.isNotEmpty)
        CareRow(
          tall: tablet,
          icon: 'stethoscope',
          title: queue.title,
          detail: queue.line,
          onTap: () => queue.to.startsWith('/visits') ? context.go(queue.to) : context.push(queue.to),
        ),
      CareRow(
        tall: tablet,
        icon: 'calendar',
        title: tr('Choose a specialist'),
        detail: first == null ? tr('Pick a day and a time') : tr('Free today from {0}', [ClinicClock.time(first.at)]),
        onTap: () => context.go('/find-care'),
      ),
      if (again != null)
        CareRow(
          tall: tablet,
          icon: 'repeat',
          title: tr('Book again'),
          detail: again.name,
          onTap: () => context.go('/find-care?clinician=${again.id}'),
        ),
    ];

    final parts = <Widget>[
      if (needTime.isNotEmpty) _NewTimeNeeded(visits: needTime, data: data),
      if (next != null)
        _NextVisit(visit: next, data: data, calm: needTime.isNotEmpty)
      else if (needTime.isEmpty)
        const _NoVisit(),
      _Part(
        title: tr('Book'),
        children: tablet
            ? [
                IntrinsicHeight(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      for (final (i, service) in services.indexed) ...[
                        if (i > 0) const SizedBox(width: 12),
                        Expanded(child: service),
                      ],
                    ],
                  ),
                ),
              ]
            : services,
      ),
      if (others.isNotEmpty)
        _Part(
          title: tr('Coming up'),
          link: tr('See all'),
          onLink: () => context.go('/visits'),
          children: [for (final visit in others.take(_rows)) VisitCard(visit: visit, data: data)],
        )
      else if (next == null && needTime.isEmpty)
        _Part(
          title: tr('Coming up'),
          children: [
            CareEmpty(
              icon: 'calendar',
              title: tr('Your visits will be listed here'),
              line: tr('Who you are seeing, where and when, with a text before each one.'),
            ),
          ],
        ),
      if (today.open.isNotEmpty)
        _FreeToday(open: today.open.take(_faces).toList(), side: tablet ? 28 : 16)
      else if (today.unread)
        CareEmpty(
          icon: 'clock',
          title: tr("Today's free times could not be read"),
          line: tr('Find care still shows the days ahead.'),
          action: tr('Try again'),
          onAction: _read,
        ),
    ];
    return [
      for (final (i, part) in parts.indexed)
        Padding(
          padding: EdgeInsets.only(top: i == 0 ? 0 : 22),
          child: Rise(index: i, child: part),
        ),
    ];
  }
}

/// What today still holds: the queue's sessions, and each clinician's next
/// free time from the endpoint Find care uses (FR-DIR-02), so what is shown
/// here can be booked.
class _Today extends ChangeNotifier {
  List<QueueSession>? sessions;
  bool sessionsFailed = false;
  List<({Clinician clinician, DateTime at})> open = const [];

  /// Nobody's times could be read; one missing from the row misleads nobody.
  bool unread = false;
  int _asked = 0;
  bool _gone = false;

  Future<void> read(Api api, PatientData data) async {
    final asked = ++_asked;
    bool stale() => _gone || asked != _asked;
    final units = queueUnits(data);

    final queue = units.isEmpty
        ? Future<void>.value()
        : readSessions(api, units).then((read) {
            if (stale()) return;
            // They stay on screen through a failed refresh.
            sessions = read.sessions ?? sessions;
            sessionsFailed = read.failed;
            notifyListeners();
          });

    final date = ClinicClock.isoDate(DateTime.now());
    var refused = 0;
    var answered = 0;
    final free = await Future.wait([
      for (final clinician in data.bookable)
        if (specialistTypes(data.types, clinician.clinicId).firstOrNull case final AppointmentType type)
          api
              .get(
                '/clinicians/${Uri.encodeComponent(clinician.id)}/slots?date=$date&typeId=${Uri.encodeComponent(type.id)}',
              )
              .then<({Clinician clinician, DateTime at})?>((found) {
                final slots = found['slots'] as List? ?? const [];
                answered++;
                if (slots.isEmpty) return null;
                return (clinician: clinician, at: DateTime.parse((slots.first as Map)['startAt'] as String));
              })
              .catchError((Object _) {
                refused++;
                return null;
              }),
    ]);
    if (!stale()) {
      // Shown once everyone has answered: a row that sorts itself as each
      // answer arrives carries the reader along with it.
      open = free.nonNulls.toList()..sort((a, b) => a.at.compareTo(b.at));
      unread = refused > 0 && answered == 0;
      notifyListeners();
    }
    await queue;
  }

  @override
  void dispose() {
    _gone = true;
    super.dispose();
  }
}

/// A part of the page: its name, then its cards, one under the other.
class _Part extends StatelessWidget {
  const _Part({required this.title, required this.children, this.link, this.onLink});
  final String title;
  final String? link;
  final VoidCallback? onLink;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      CarePart(title, link: link, onLink: onLink),
      if (link == null) const SizedBox(height: 10),
      for (final (i, child) in children.indexed) ...[if (i > 0) const SizedBox(height: 10), child],
    ],
  );
}

/// Visits whose time no longer works, first on Home. One is told in a
/// sentence with one button; several are a list, each opening its own visit,
/// where the new times are offered.
class _NewTimeNeeded extends StatelessWidget {
  const _NewTimeNeeded({required this.visits, required this.data});
  final List<Appointment> visits;
  final PatientData data;

  /// Rows before the rest are left to My visits.
  static const _shown = 3;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final only = visits.first;
    final several = visits.length > 1;
    final chooses = choosesOwnTime(data.typeOf(only));
    String who(Appointment a) => clinicianName(data.clinicianOf(a));
    return CareCard(
      color: look.waitSoft,
      lifted: false,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            header: true,
            child: Text(
              several
                  ? tr('{0} visits need a new time', [visits.length])
                  : (chooses ? tr('Choose a new time') : tr('Your visit needs a new time')),
              style: Words.title(look.title),
            ),
          ),
          const SizedBox(height: 7),
          Text(
            several
                ? tr('These times no longer work. Please do not come at them.')
                : tr(
                    '{0} can no longer see you on {1} at '
                    '{2}. Please do not come at that time.',
                    [who(only), ClinicClock.day(only.startAt), ClinicClock.time(only.startAt)],
                  ),
            style: Words.body(look.title),
          ),
          const SizedBox(height: 14),
          if (!several)
            CarePills(
              pills: [
                CarePill(
                  chooses ? tr('See free times') : tr('See what to do'),
                  onTap: () => context.go('/visits/${only.id}'),
                ),
              ],
            )
          else ...[
            for (final (i, visit) in visits.take(_shown).indexed) ...[
              if (i > 0) const SizedBox(height: 8),
              CareCard(
                radius: 20,
                lifted: false,
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
                onTap: () => context.go('/visits/${visit.id}'),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(who(visit), style: Words.body(look.title, weight: 700)),
                          Text(
                            tr('Was {0}, {1}', [ClinicClock.day(visit.startAt), ClinicClock.time(visit.startAt)]),
                            style: Words.detail(look.detail),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 10),
                    AtriaIcon('chevronRight', size: 16, color: look.nextInk),
                  ],
                ),
              ),
            ],
            if (visits.length > _shown)
              Align(
                alignment: Alignment.centerLeft,
                child: CareLink(tr('See all {0}', [visits.length]), onTap: () => context.go('/visits')),
              ),
          ],
        ],
      ),
    );
  }
}

/// The next visit as one statement: when, with whom, and the ways to act on
/// it. Calm, it is white, while another visit waits for a new time.
class _NextVisit extends StatelessWidget {
  const _NextVisit({required this.visit, required this.data, required this.calm});
  final Appointment visit;
  final PatientData data;
  final bool calm;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final clinician = data.clinicianOf(visit);
    final clinic = data.clinicOf(visit);
    final day = ClinicClock.near(visit.startAt);
    final time = ClinicClock.time(visit.startAt);
    final where = [clinician?.specialty, clinic?.name].nonNulls.where((s) => s.isNotEmpty).join(' · ');
    final reminder = const ['ARRIVED', 'IN_CONSULTATION'].contains(visit.state)
        ? null
        : reminderAt(visit, data.reminderLeadHours);
    final reminded = reminder == null || !reminder.isAfter(DateTime.now())
        ? null
        : tr('We will text you {0} at {1}', [ClinicClock.day(reminder), ClinicClock.time(reminder)]);
    final (state, tone) = stateLabel(visit.state);
    void open() => context.go('/visits/${visit.id}');
    void directions() => unawaited(launchUrl(clinic!.directions, mode: LaunchMode.externalApplication));
    final placed = clinic?.address?.isNotEmpty ?? false;

    List<Widget> facts(Color ink, Color quiet) => [
      Text(visitName(visit, data), style: Words.name(ink, weight: 600)),
      if (where.isNotEmpty) ...[const SizedBox(height: 4), Text(where, style: Words.detail(quiet))],
      if (reminded != null) ...[
        const SizedBox(height: 8),
        Row(
          children: [
            AtriaIcon('bell', size: 15, color: quiet),
            const SizedBox(width: 8),
            Expanded(child: Text(reminded, style: Words.detail(quiet, weight: 600))),
          ],
        ),
      ],
    ];

    if (calm) {
      return _Part(
        title: tr('Next visit'),
        children: [
          CareCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // The day and the hour at the two ends of one line.
                SizedBox(
                  width: double.infinity,
                  child: Wrap(
                    alignment: WrapAlignment.spaceBetween,
                    spacing: 12,
                    children: [
                      Text(day, style: Words.title(look.title)),
                      Text(time, style: Words.title(look.onSoft)),
                    ],
                  ),
                ),
                const SizedBox(height: 6),
                ...facts(look.title, look.detail),
                if (!const ['BOOKED', 'CONFIRMED'].contains(visit.state)) ...[
                  const SizedBox(height: 10),
                  CareChip(state, tone: tone),
                ],
                const SizedBox(height: 16),
                CarePills(
                  pills: [
                    CarePill(tr('View details'), kind: PillKind.soft, onTap: open),
                    if (placed) CarePill(tr('Directions'), icon: 'pin', kind: PillKind.soft, onTap: directions),
                  ],
                ),
              ],
            ),
          ),
        ],
      );
    }

    return CareStatement(
      eyebrow: tr('NEXT VISIT · {0}', [state.toUpperCase()]),
      title: '$day, $time',
      facts: facts(onStatement, quietOnStatement),
      actions: [
        Expanded(
          child: CarePill(tr('View details'), kind: PillKind.onStatement, onTap: open),
        ),
        if (placed) _RoundOnStatement('pin', tr('Directions'), directions),
        _RoundOnStatement('calendar', tr('Add to calendar'), () => unawaited(addToCalendar(context, visit, data))),
      ],
    );
  }
}

class _RoundOnStatement extends StatelessWidget {
  const _RoundOnStatement(this.icon, this.label, this.onTap);
  final String icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(left: 10),
    child: CareIconButton(
      icon,
      label: label,
      size: 48,
      iconSize: 18,
      color: onStatement,
      fill: onStatement.withValues(alpha: .12),
      edge: onStatement.withValues(alpha: .5),
      onTap: onTap,
    ),
  );
}

/// Nothing booked: what Atria does, and where to start.
class _NoVisit extends StatelessWidget {
  const _NoVisit();

  @override
  Widget build(BuildContext context) => CareStatement(
    eyebrow: tr('NO VISIT BOOKED'),
    title: tr('Find a time that suits you.'),
    facts: [
      Text(
        tr('Choose a clinician, pick a day and hold a time. A text reminds you before it.'),
        style: Words.body(quietOnStatement),
      ),
    ],
    actions: [
      Expanded(
        child: CarePill(tr('Find care'), kind: PillKind.onStatement, onTap: () => context.go('/find-care')),
      ),
    ],
  );
}

/// A visit in a list: the whole card opens it. It says how a visit stands
/// only when that is not as planned.
class VisitCard extends StatelessWidget {
  const VisitCard({super.key, required this.visit, required this.data});
  final Appointment visit;
  final PatientData data;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final (state, tone) = stateLabel(visit.state);
    final going = asPlanned.contains(visit.state);
    // A queue place has an arrival, not an appointed minute.
    final time = visit.sessionId != null && going
        ? tr('arrive {0}', [ClinicClock.time(visit.startAt)])
        : ClinicClock.time(visit.startAt);
    final name = visitName(visit, data);
    final detail = [
      if (!going) state,
      time,
      data.clinicOf(visit)?.name,
    ].nonNulls.where((s) => s.isNotEmpty).join(' · ');
    return CareRow(
      leading: CareDate(month: ClinicClock.month(visit.startAt), date: ClinicClock.date(visit.startAt)),
      title: name,
      detail: detail,
      detailColor: tone == Tone.cancelled ? look.bad : null,
      semanticLabel: '$name, ${ClinicClock.long(visit.startAt)}, $detail',
      onTap: () => context.go('/visits/${visit.id}'),
    );
  }
}

/// The clinicians with an opening left today, soonest first: faces to swipe
/// through, edge to edge under a thumb.
class _FreeToday extends StatelessWidget {
  const _FreeToday({required this.open, required this.side});
  final List<({Clinician clinician, DateTime at})> open;

  /// The page's margin, which the row runs past.
  final double side;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        CarePart(tr('Free today'), link: tr('See all'), onLink: () => context.go('/find-care')),
        LayoutBuilder(
          builder: (context, box) => OverflowBox(
            fit: OverflowBoxFit.deferToChild,
            minWidth: box.maxWidth + side * 2,
            maxWidth: box.maxWidth + side * 2,
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              padding: EdgeInsets.symmetric(horizontal: side - 6, vertical: 2),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final (:clinician, :at) in open)
                    Pressable(
                      radius: 24,
                      ink: look.next,
                      semanticLabel: tr('{0}, {1}, next free at {2}', [
                        clinician.name,
                        clinician.specialty ?? '',
                        ClinicClock.time(at),
                      ]),
                      onTap: () => context.go('/find-care?clinician=${clinician.id}'),
                      builder: (context, pressed) => Container(
                        width: 84,
                        padding: const EdgeInsets.symmetric(vertical: 4),
                        child: Column(
                          children: [
                            AnimatedContainer(
                              duration: const Duration(milliseconds: 200),
                              width: 68,
                              height: 68,
                              padding: const EdgeInsets.all(4),
                              decoration: BoxDecoration(
                                borderRadius: BorderRadius.circular(pressed ? 24 : 34),
                                border: Border.all(color: look.light, width: 2),
                              ),
                              child: DecoratedBox(
                                decoration: BoxDecoration(
                                  color: look.soft,
                                  borderRadius: BorderRadius.circular(pressed ? 20 : 30),
                                ),
                                child: Center(
                                  child: Text(
                                    initials(clinician.givenName, clinician.familyName),
                                    style: Words.name(look.onSoft).copyWith(fontSize: 19),
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(height: 8),
                            Text(
                              clinician.familyName ?? '',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Words.small(look.title).copyWith(fontSize: 13),
                            ),
                            Text(
                              ClinicClock.time(at),
                              style: Words.small(look.nextInk, weight: 700).copyWith(fontSize: 13),
                            ),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}
