import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/api.dart';
import '../patient/answers.dart';
import '../patient/calendar.dart';
import '../patient/data.dart';
import '../patient/intake.dart';
import '../theme/look.dart';
import '../theme/theme.dart';
import '../theme/tokens.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/filters.dart';
import '../ui/glass.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/loading.dart';
import '../ui/search.dart';
import '../ui/widgets.dart';
import '../ui/expressive.dart';

const _longDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const _longMonths = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/// To the unit's own door when the hospital has placed it (Clinic.directions).
Future<void> openDirections(Clinic? clinic) async {
  if (clinic == null) return;
  await launchUrl(clinic.directions, mode: LaunchMode.externalApplication);
}

/// Visits on one page before the rest are paged, and before a search is worth its room.
const _rows = 50;
const _searchFrom = 8;

/// My visits: what waits for an answer, what is coming up and what is over
/// (FR-VIS-01), as web/src/patient/Visits.tsx has it on a phone.
///
/// Each visit is its own card, and the one that waits for the patient comes
/// first, whatever its date. Searching and filtering are offered once there
/// are enough visits to look through.
class VisitsScreen extends StatefulWidget {
  const VisitsScreen({super.key, required this.store, this.past = false});
  final PatientStore store;
  final bool past;

  @override
  State<VisitsScreen> createState() => _VisitsScreenState();
}

class _VisitsScreenState extends State<VisitsScreen> {
  late bool showPast = widget.past;
  final search = TextEditingController();
  final filterKey = GlobalKey();
  int page = 0;
  String? specialty;
  String? clinicianId;
  String? clinicId;

  @override
  void initState() {
    super.initState();
    search.addListener(() => setState(() => page = 0));
  }

  // My visits stays alive in its tab, so a link to the past ones turns the
  // page that is already there.
  @override
  void didUpdateWidget(VisitsScreen old) {
    super.didUpdateWidget(old);
    if (old.past != widget.past) showPast = widget.past;
  }

  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  void clear() {
    setState(() {
      specialty = clinicianId = clinicId = null;
      page = 0;
    });
    search.clear();
  }

  void show(int tab) {
    clear();
    setState(() => showPast = tab == 1);
  }

  int get filters => [specialty, clinicianId, clinicId].nonNulls.length;

  List<Appointment> matching(List<Appointment> visits, PatientData data) {
    final words = search.text.trim();
    return [
      for (final a in visits)
        if ((specialty == null || data.clinicianOf(a)?.specialty == specialty) &&
            (clinicianId == null || a.clinicianId == clinicianId) &&
            (clinicId == null || a.clinicId == clinicId) &&
            (words.isEmpty ||
                rank(
                      [
                        visitName(a, data),
                        data.clinicianOf(a)?.specialty,
                        data.clinicOf(a)?.name,
                        a.reference,
                      ].nonNulls.join(' '),
                      words,
                    ) >
                    0))
          a,
    ];
  }

  /// What this patient's visits have in them, most visited first.
  ({List<FilterOption> specialties, List<FilterOption> clinicians, List<FilterOption> units}) _choices(
    PatientData data,
  ) {
    final all = data.appointments;
    return (
      specialties: byPopularity(all, (a) => data.clinicianOf(a)?.specialty),
      clinicians: [
        for (final o in byPopularity(all, (a) => data.clinicianOf(a)?.id))
          o.relabel(data.clinicians.firstWhere((c) => c.id == o.id).name),
      ],
      units: [
        for (final o in byPopularity(all, (a) => data.clinicOf(a)?.id))
          o.relabel(data.clinics.firstWhere((c) => c.id == o.id).name),
      ],
    );
  }

  SuggestionGroup _group(String id, String label, String icon, List<FilterOption> options, ValueChanged<String> pick) =>
      SuggestionGroup(
        id: id,
        label: label,
        icon: icon,
        items: [
          for (final o in options)
            Suggestion(
              id: o.id,
              label: o.label,
              hint: o.count == 1 ? '1 visit' : '${o.count} visits',
              onPick: () {
                search.clear();
                setState(() => pick(o.id));
              },
            ),
        ],
      );

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.store,
    builder: (context, _) {
      final tablet = context.isTablet;
      final side = tablet ? 28.0 : 16.0;
      return RefreshIndicator(
        color: context.look.next,
        onRefresh: () => widget.store.reload(quiet: true),
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 18, side, tablet ? 40 : 120),
          children: [
            Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 760),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(left: 4, bottom: 6),
                      child: Semantics(header: true, child: Text('My visits', style: Words.title(context.look.title))),
                    ),
                    ...switch (widget.store.state) {
                      DataLoading() => const [CareLoading('Loading your visits', height: 420)],
                      DataFailed(:final message) => [
                        const SizedBox(height: 8),
                        CareEmpty(
                          icon: 'alert',
                          title: 'Your visits could not be read',
                          line: message,
                          action: 'Try again',
                          onAction: () => unawaited(widget.store.reload()),
                        ),
                      ],
                      DataReady(:final data) => _content(data),
                    },
                  ],
                ),
              ),
            ),
          ],
        ),
      );
    },
  );

  List<Widget> _content(PatientData data) {
    Ask? ask(Appointment a) => askOf(a, data.typeOf(a));
    final asking = data.appointments.where((a) => ask(a) != null).toList()
      ..sort((a, b) => a.startAt.compareTo(b.startAt));
    final inTab = showPast
        ? past(data.appointments).where((a) => !asking.contains(a)).toList()
        : [...asking, ...upcoming(data.appointments).where((a) => !asking.contains(a))];
    final shown = matching(inTab, data);
    final pages = Pages(shown, _rows, page);
    final asked = pages.shown.where(asking.contains).toList();
    final rest = pages.shown.where((a) => !asking.contains(a)).toList();
    final choices = _choices(data);
    var index = 0;
    Iterable<Widget> cards(List<Appointment> visits) sync* {
      for (final (i, visit) in visits.indexed) {
        if (i > 0) yield const SizedBox(height: 12);
        yield Rise(
          key: ValueKey(visit.id),
          index: index++,
          child: VisitItem(visit: visit, data: data, ask: ask(visit)),
        );
      }
    }

    return [
      CareTabs(labels: const ['Coming up', 'Past'], at: showPast ? 1 : 0, onPick: show),
      if (data.appointments.length >= _searchFrom) ...[
        const SizedBox(height: 12),
        SearchSuggest(
          controller: search,
          placeholder: 'Doctor, specialty or reference',
          groups: [
            _group('clinicians', 'Doctors', 'user', choices.clinicians, (id) => clinicianId = id),
            _group('specialties', 'Specialties', 'stethoscope', choices.specialties, (id) => specialty = id),
            _group('units', 'Units', 'building', choices.units, (id) => clinicId = id),
          ],
          trailing: CareIconButton(
            key: filterKey,
            'filter',
            label: filters == 0 ? 'Filters' : 'Filters, $filters set',
            size: 44,
            iconSize: 17,
            fill: filters == 0 ? null : context.look.navy,
            color: filters == 0 ? null : context.look.card,
            onTap: () => unawaited(
              showFilterMenu(
                context,
                title: 'Filter my visits',
                anchor: filterKey,
                results: () => switch (matching(inTab, data).length) {
                  1 => 'Show 1 visit',
                  final n => 'Show $n visits',
                },
                onClear: clear,
                sections: () => [
                  FilterSection(
                    id: 'specialty',
                    label: 'Specialty',
                    options: choices.specialties,
                    value: specialty,
                    onChange: (v) => setState(() => specialty = v),
                  ),
                  FilterSection(
                    id: 'clinician',
                    label: 'Doctor',
                    allLabel: 'Any doctor',
                    options: choices.clinicians,
                    value: clinicianId,
                    onChange: (v) => setState(() => clinicianId = v),
                  ),
                  FilterSection(
                    id: 'unit',
                    label: 'Unit',
                    allLabel: 'Any unit',
                    options: choices.units,
                    value: clinicId,
                    onChange: (v) => setState(() => clinicId = v),
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
      const SizedBox(height: 16),
      if (asked.isNotEmpty) ...[
        const CarePart('Needs your answer'),
        const SizedBox(height: 10),
        ...cards(asked),
        if (rest.isNotEmpty) ...[const SizedBox(height: 22), const CarePart('Coming up'), const SizedBox(height: 10)],
      ],
      ...cards(rest),
      if (inTab.isEmpty)
        Rise(
          child: showPast
              ? const CareEmpty(
                  icon: 'clock',
                  title: 'No past visits',
                  line: 'Visits you have been to, and any that were cancelled, are kept here.',
                )
              : CareEmpty(
                  icon: 'calendar',
                  title: data.appointments.isEmpty ? 'No visits yet' : 'Nothing booked',
                  line: data.appointments.isEmpty
                      ? 'Book one and it shows here, with when to come and where to go.'
                      : 'Your next visit shows here once you book it.',
                  action: 'Find care',
                  onAction: () => context.go('/find-care'),
                ),
        )
      else if (shown.isEmpty)
        CareEmpty(
          icon: 'search',
          title: 'No visit matches',
          line: 'Try another name or reference, or clear the search.',
          action: 'Clear search and filters',
          onAction: clear,
        ),
      if (shown.length > _rows) ...[
        const SizedBox(height: 12),
        Pager.of(
          pages,
          onPrevious: () => setState(() => page = pages.page - 1),
          onNext: () => setState(() => page = pages.page + 1),
        ),
      ],
    ];
  }
}

/// One visit in the list. The whole card opens it, and a label shows only when
/// something is not as planned. One that waits for an answer is amber and says
/// what it asks.
class VisitItem extends StatelessWidget {
  const VisitItem({super.key, required this.visit, required this.data, this.ask});
  final Appointment visit;
  final PatientData data;
  final Ask? ask;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final name = visitName(visit, data);
    final when = visitWhen(visit);
    final where = [
      data.clinicianOf(visit)?.specialty,
      data.clinicOf(visit)?.name,
    ].nonNulls.where((s) => s.isNotEmpty).join(' · ');
    final (state, tone) = standingOf(visit, data);
    final asks = ask == null ? null : askingWords(ask!, visit);
    final labelled = asks == null && !asPlanned.contains(visit.state);
    final day = isRequest(visit) ? visit.createdAt : visit.startAt;
    return CareCard(
      color: asks == null ? null : Color.alphaBlend(look.waitSoft.withValues(alpha: .62), look.card),
      onTap: () => context.go('/visits/${visit.id}'),
      semanticLabel: asks == null
          ? [name, when, where, if (labelled) state].where((s) => s.isNotEmpty).join(', ')
          : '$name, ${asks.$1}, ${asks.$2}',
      padding: const EdgeInsets.fromLTRB(16, 16, 12, 16),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 60),
        child: Row(
          children: [
            CareDate(
              month: ClinicClock.month(day),
              date: ClinicClock.date(day),
              fill: asks == null ? null : Color.alphaBlend(look.waitMark.withValues(alpha: .16), look.waitSoft),
              ink: asks == null ? null : look.wait,
            ),
            const SizedBox(width: 16),
            Expanded(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(name, style: Words.name(look.title, weight: 700)),
                  const SizedBox(height: 3),
                  if (asks != null) ...[
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Padding(
                          padding: const EdgeInsets.only(top: 2),
                          child: AtriaIcon('alert', size: 15, color: look.wait),
                        ),
                        const SizedBox(width: 6),
                        Expanded(child: Text(asks.$1, style: Words.detail(look.wait, weight: 600))),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text(asks.$2, style: Words.detail(look.onSoft, weight: 700)),
                  ] else ...[
                    Text(when, style: Words.detail(look.title, weight: 600)),
                    if (where.isNotEmpty) ...[const SizedBox(height: 2), Text(where, style: Words.detail(look.detail))],
                    if (labelled) ...[const SizedBox(height: 7), CareChip(state, tone: tone)],
                  ],
                ],
              ),
            ),
            const SizedBox(width: 8),
            AtriaIcon('chevronRight', size: 18, color: look.detail),
          ],
        ),
      ),
    );
  }
}

/// A small tinted pill (36:14): status hue at low opacity with a hairline of it.
class Pill extends StatelessWidget {
  const Pill({super.key, required this.text, required this.colour, this.icon});
  final String text;
  final Color colour;
  final String? icon;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: colour.withValues(alpha: .1),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: colour.withValues(alpha: .45)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[AtriaIcon(icon!, size: 12, color: colour), const SizedBox(width: 5)],
          Text(
            text.toUpperCase(),
            semanticsLabel: text,
            style: AtriaType.body(
              size: 11.5,
              weight: FontWeight.w600,
              color: colour,
              height: 1.2,
            ).copyWith(letterSpacing: .46),
          ),
        ],
      ),
    );
  }
}

class OutlineDanger extends StatelessWidget {
  const OutlineDanger({super.key, required this.label, required this.onTap, this.height = 46});
  final String label;
  final VoidCallback? onTap;
  final double height;

  @override
  Widget build(BuildContext context) {
    return PressableSurface(
      color: Colors.white,
      border: Border.all(color: AtriaColors.cancelled, width: 1.5),
      radius: 16,
      height: height,
      ink: AtriaColors.cancelled,
      onTap: onTap,
      child: Text(
        label,
        style: AtriaType.body(size: 13.5, weight: FontWeight.w600, color: AtriaColors.cancelledInk),
      ),
    );
  }
}

class SmallPrimary extends StatelessWidget {
  const SmallPrimary({super.key, required this.label, required this.onTap, this.height = 46, this.busy = false});
  final String label;
  final VoidCallback? onTap;
  final double height;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      child: PressableSurface(
        gradient: onTap == null ? AtriaGradients.disabled : accentGradient(160),
        shadow: onTap == null ? null : const BoxShadow(offset: Offset(0, 6), blurRadius: 16, color: Color(0x4D2F6BE4)),
        radius: 16,
        height: height,
        ink: Colors.white,
        onTap: busy ? null : onTap,
        child: busy
            ? LoadingIndicator(size: 22, color: Colors.white, label: label)
            : Text(
                label,
                style: AtriaType.body(size: 13.5, weight: FontWeight.w600, color: Colors.white),
              ),
      ),
    );
  }
}

/// "Mobile · Visit details" (Figma 36:115): when, who, where, the reminder
/// and what has happened, with cancel and move in a dock (FR-VIS-02).
class VisitDetailScreen extends StatelessWidget {
  const VisitDetailScreen({super.key, required this.id, required this.store, this.cancel = false});
  final String id;
  final PatientStore store;
  final bool cancel;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final state = store.state;
        if (state is! DataReady) return const Scaffold(body: Center(child: LoadingIndicator()));
        final data = state.data;
        final a = data.appointments.where((x) => x.id == id).firstOrNull;
        if (a == null) {
          return Scaffold(
            body: PageBackground(
              child: SafeArea(
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _TopBar(title: 'Visit details'),
                      const SizedBox(height: 20),
                      const Notice('That visit is not on your list.', tone: NoticeTone.error),
                    ],
                  ),
                ),
              ),
            ),
          );
        }
        return _Detail(appointment: a, data: data, store: store, openCancel: cancel);
      },
    );
  }
}

class _TopBar extends StatelessWidget {
  const _TopBar({required this.title});
  final String title;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Glass(
          radius: 16,
          height: 46,
          semanticLabel: 'Back to your visits',
          onTap: () => context.canPop() ? context.pop() : context.go('/visits'),
          child: const SizedBox(
            width: 46,
            child: Center(child: AtriaIcon('chevronLeft', size: 19, color: AtriaColors.ink800)),
          ),
        ),
        Expanded(
          child: Text(
            title,
            textAlign: TextAlign.center,
            style: AtriaType.display(size: 17, weight: FontWeight.w600).copyWith(letterSpacing: 0),
          ),
        ),
        const SizedBox(width: 46),
      ],
    );
  }
}

class _Detail extends StatefulWidget {
  const _Detail({required this.appointment, required this.data, required this.store, required this.openCancel});
  final Appointment appointment;
  final PatientData data;
  final PatientStore store;
  final bool openCancel;

  @override
  State<_Detail> createState() => _DetailState();
}

class _DetailState extends State<_Detail> {
  bool confirming = false;
  String? said;

  @override
  void initState() {
    super.initState();
    if (widget.openCancel) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) cancelVisit(context, widget.appointment, widget.data, widget.store);
      });
    }
  }

  Future<void> confirm() async {
    setState(() => confirming = true);
    try {
      await widget.store.api.send('POST', '/appointments/${widget.appointment.id}/confirm');
      await widget.store.reload();
    } on ApiError catch (e) {
      if (mounted) setState(() => said = e.message);
    } finally {
      if (mounted) setState(() => confirming = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final a = widget.appointment;
    final data = widget.data;
    final clinician = data.clinicianOf(a);
    final clinic = data.clinicOf(a);
    final type = data.typeOf(a);
    final (label, _) = stateLabel(a.state);
    final active = activeStates.contains(a.state) && isAhead(a, DateTime.now());
    final local = ClinicClock.local(a.startAt);
    final minutes = a.endAt.difference(a.startAt).inMinutes;
    final reminderAt = a.startAt.subtract(const Duration(hours: 24));
    final hasDock = active;

    return Scaffold(
      extendBody: true,
      body: PageBackground(
        child: SafeArea(
          bottom: false,
          child: ListView(
            padding: EdgeInsets.fromLTRB(20, 26, 20, hasDock ? 120 : 40),
            children: [
              const Rise(child: _TopBar(title: 'Visit details')),
              const SizedBox(height: 20),
              Rise(
                index: 1,
                child: _WhenCard(
                  tag: label,
                  title: a.state == 'REQUESTED'
                      ? 'Closed'
                      : a.state == 'DECLINED'
                      ? 'Not scheduled'
                      : '${_longDays[local.weekday - 1].substring(0, 3)} ${local.day} ${_longMonths[local.month - 1]} ${local.year}',
                  sub: [
                    type?.name,
                    if (minutes > 0 && a.sessionId == null) '$minutes minutes',
                  ].whereType<String>().join(' · '),
                  cells: a.state == 'REQUESTED'
                      ? [('STATUS', 'Closed'), ('TIME', 'None'), ('REF', a.reference)]
                      : a.state == 'DECLINED'
                      ? [('STATUS', 'Declined'), ('TIME', 'None'), ('REF', a.reference)]
                      : a.sessionId != null
                      ? [
                          ('ARRIVE', ClinicClock.time(a.startAt)),
                          ('PLACE', '${a.position ?? '-'}'),
                          ('REF', a.reference),
                        ]
                      : [
                          ('STARTS', ClinicClock.time(a.startAt)),
                          ('ENDS', ClinicClock.time(a.endAt)),
                          ('REF', a.reference),
                        ],
                ),
              ),
              if (said != null) ...[const SizedBox(height: 16), Notice(said!, tone: NoticeTone.error)],
              if (a.state == 'REQUESTED' || a.state == 'DECLINED') ...[
                const SizedBox(height: 16),
                Rise(
                  index: 2,
                  child: _RequestCard(appointment: a, unit: clinic?.name),
                ),
              ],
              if (a.state == 'DISRUPTED') ...[
                const SizedBox(height: 16),
                Rise(
                  index: 2,
                  child: NewTimeOffer(appointment: a, store: widget.store),
                ),
              ],
              const SizedBox(height: 16),
              Rise(
                index: 2,
                child: Glass(
                  radius: 26,
                  padding: const EdgeInsets.all(16),
                  child: Row(
                    children: [
                      Container(
                        width: 54,
                        height: 54,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          gradient: cssGradient(145, const [Color(0xFF5B8DF2), Color(0xFF2A62DC)], [.141, .859]),
                          borderRadius: BorderRadius.circular(18),
                        ),
                        child: clinician == null
                            ? const AtriaIcon('stethoscope', size: 22, color: Colors.white)
                            : Text(
                                initials(clinician.givenName, clinician.familyName),
                                style: AtriaType.display(size: 16, weight: FontWeight.w600, color: Colors.white),
                              ),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              clinician?.name ??
                                  (a.sessionId != null ? 'The doctor on duty' : 'A clinician is assigned when placed'),
                              style: AtriaType.display(size: 16, weight: FontWeight.w600).copyWith(letterSpacing: 0),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              [clinician?.specialty, clinic?.name].whereType<String>().join(' · '),
                              style: AtriaType.body(size: 12.5, color: AtriaColors.inkSoft, height: 1.3),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Rise(index: 3, child: _WhereCard(clinic: clinic)),
              if (active && a.sessionId == null) ...[
                const SizedBox(height: 16),
                Rise(
                  index: 4,
                  child: Glass(
                    radius: 26,
                    padding: const EdgeInsets.all(18),
                    child: Row(
                      children: [
                        Container(
                          width: 42,
                          height: 42,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: AtriaColors.awaiting.withValues(alpha: .14),
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: const AtriaIcon('bell', size: 19, color: AtriaColors.awaitingInk),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Reminder',
                                style: AtriaType.display(size: 15, weight: FontWeight.w600).copyWith(letterSpacing: 0),
                              ),
                              Text(
                                reminderAt.isAfter(DateTime.now())
                                    ? 'A text goes out ${ClinicClock.day(reminderAt)} at ${ClinicClock.time(reminderAt)}, a day before.'
                                    : 'Too close for a reminder: your confirmation came by text instead.',
                                style: AtriaType.body(size: 12.5, color: AtriaColors.inkMuted, height: 1.4),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
              if (type?.intakeForm != null) ...[
                const SizedBox(height: 16),
                Rise(
                  index: 4,
                  child: BeforeVisitCard(
                    api: widget.store.api,
                    appointmentId: a.id,
                    clinician: clinician?.name ?? 'your clinician',
                  ),
                ),
              ],
              if (active) ...[
                const SizedBox(height: 16),
                SecondaryButton(
                  label: 'Add to calendar',
                  leading: const AtriaIcon('calendar', size: 18, color: AtriaColors.blue600),
                  onPressed: () => addToCalendar(context, a, data),
                ),
              ],
              if (active && a.state == 'BOOKED') ...[
                const SizedBox(height: 12),
                SmallPrimary(label: "I'll be there", busy: confirming, onTap: confirm, height: 50),
              ],
              const SizedBox(height: 16),
              Rise(index: 5, child: _History(appointment: a)),
            ],
          ),
        ),
      ),
      bottomNavigationBar: hasDock
          ? SafeArea(
              minimum: const EdgeInsets.fromLTRB(16, 0, 16, 16),
              child: Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  gradient: cssGradient(170, [
                    Colors.white.withValues(alpha: .94),
                    Colors.white.withValues(alpha: .78),
                  ]),
                  borderRadius: BorderRadius.circular(28),
                  border: Border.all(color: Colors.white),
                  boxShadow: const [BoxShadow(offset: Offset(0, 10), blurRadius: 30, color: Color(0x290F295E))],
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: OutlineDanger(
                        label: a.sessionId != null ? 'Give up place' : 'Cancel',
                        height: 50,
                        onTap: () => cancelVisit(context, a, data, widget.store),
                      ),
                    ),
                    if (a.sessionId == null && a.state != 'DISRUPTED') ...[
                      const SizedBox(width: 12),
                      Expanded(
                        child: SmallPrimary(
                          label: 'Reschedule',
                          height: 50,
                          onTap: () => showModalBottomSheet<void>(
                            useRootNavigator: true,
                            context: context,
                            isScrollControlled: true,
                            showDragHandle: true,
                            backgroundColor: AtriaColors.surfacePanel,
                            builder: (_) => SafeArea(
                              child: Padding(
                                padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
                                child: NewTimeOffer(appointment: a, store: widget.store, move: true),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            )
          : null,
    );
  }
}

/// The blue card at the top of the visit (36:116).
class _WhenCard extends StatelessWidget {
  const _WhenCard({required this.tag, required this.title, required this.sub, required this.cells});
  final String tag;
  final String title;
  final String sub;
  final List<(String, String)> cells;

  @override
  Widget build(BuildContext context) {
    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        gradient: cssGradient(
          151,
          const [AtriaColors.blue500, AtriaColors.blue600, Color(0xFF1E52C4)],
          [.144, .472, .856],
        ),
        borderRadius: BorderRadius.circular(30),
        boxShadow: const [BoxShadow(offset: Offset(0, 12), blurRadius: 30, color: Color(0x571E52C4))],
      ),
      child: Stack(
        children: [
          Positioned(
            right: -40,
            top: -60,
            child: Container(
              width: 200,
              height: 200,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: RadialGradient(
                  colors: [Colors.white.withValues(alpha: .2), Colors.white.withValues(alpha: .04)],
                ),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 4),
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: .16),
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(color: Colors.white.withValues(alpha: .7)),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const AtriaIcon('checkMark', size: 12, color: Colors.white),
                      const SizedBox(width: 6),
                      Text(
                        tag.toUpperCase(),
                        style: AtriaType.body(
                          size: 11,
                          weight: FontWeight.w700,
                          color: Colors.white,
                          height: 1.3,
                        ).copyWith(letterSpacing: .6),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                Text(title, style: AtriaType.display(size: 25, color: Colors.white).copyWith(height: 1.15)),
                if (sub.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text(sub, style: AtriaType.body(size: 13, color: Colors.white.withValues(alpha: .88), height: 1.3)),
                ],
                const SizedBox(height: 16),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
                  decoration: glassOnAccent(20),
                  child: Row(
                    children: [
                      for (final (k, v) in cells)
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                k,
                                style: AtriaType.body(
                                  size: 10.5,
                                  weight: FontWeight.w700,
                                  color: Colors.white.withValues(alpha: .85),
                                  height: 1.3,
                                ).copyWith(letterSpacing: .6),
                              ),
                              const SizedBox(height: 3),
                              Text(
                                v,
                                overflow: TextOverflow.ellipsis,
                                style: AtriaType.display(
                                  size: 15,
                                  weight: FontWeight.w600,
                                  color: Colors.white,
                                ).copyWith(letterSpacing: 0),
                              ),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Where (36:130): a drawn map, the unit and directions. The map is a
/// drawing, as on the web; directions open the maps app.
class _WhereCard extends StatelessWidget {
  const _WhereCard({required this.clinic});
  final Clinic? clinic;

  @override
  Widget build(BuildContext context) {
    return Glass(
      radius: 26,
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(20),
            child: SizedBox(height: 108, child: CustomPaint(painter: _MapPainter())),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      clinic?.name ?? 'The unit',
                      style: AtriaType.body(
                        size: 14,
                        weight: FontWeight.w700,
                        color: AtriaColors.inkPrimary,
                        height: 1.3,
                      ),
                    ),
                    if (clinic?.address != null)
                      Text(
                        clinic!.address!,
                        style: AtriaType.body(size: 12.5, color: AtriaColors.inkSoft, height: 1.3),
                      ),
                  ],
                ),
              ),
              PressableSurface(
                color: Colors.white,
                border: Border.all(color: AtriaColors.lineHairline, width: 1.5),
                radius: 15,
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                ink: AtriaColors.blue700,
                onTap: () => openDirections(clinic),
                child: Text(
                  'Directions',
                  style: AtriaType.body(size: 13, weight: FontWeight.w600, color: AtriaColors.ink900),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _MapPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(Offset.zero & size, Paint()..color = const Color(0xFFE6EDFA));
    final road = Paint()
      ..color = const Color(0xFFD0DCF1)
      ..strokeWidth = 10;
    canvas.drawLine(Offset(size.width * .18, 0), Offset(size.width * .18, size.height), road);
    canvas.drawLine(Offset(size.width * .7, 0), Offset(size.width * .7, size.height), road);
    canvas.drawLine(Offset(0, size.height * .62), Offset(size.width * .38, size.height * .62), road);
    final route = Paint()
      ..color = const Color(0xFFC3D2EE)
      ..strokeWidth = 12
      ..style = PaintingStyle.stroke
      ..strokeJoin = StrokeJoin.round;
    canvas.drawPath(
      Path()
        ..moveTo(0, size.height * .66)
        ..lineTo(size.width * .38, size.height * .66)
        ..lineTo(size.width * .48, size.height * .4)
        ..lineTo(size.width, size.height * .4),
      route,
    );
    final pin = Offset(size.width * .5, size.height * .44);
    canvas.drawCircle(pin, 13, Paint()..color = AtriaColors.blue600);
    canvas.drawCircle(pin, 6.5, Paint()..color = Colors.white);
    canvas.drawCircle(pin, 4, Paint()..color = AtriaColors.blue600);
  }

  @override
  bool shouldRepaint(_MapPainter old) => false;
}

class _History extends StatelessWidget {
  const _History({required this.appointment});
  final Appointment appointment;

  @override
  Widget build(BuildContext context) {
    final a = appointment;
    final (label, tone) = stateLabel(a.state);
    final asked = a.state == 'REQUESTED' || a.state == 'DECLINED';
    final entries = [
      (
        asked ? 'Asked' : 'Booked',
        '${ClinicClock.day(a.createdAt)}, ${ClinicClock.time(a.createdAt)}',
        AtriaColors.blue600,
      ),
      if (!activeStates.contains(a.state) && a.state != 'REQUESTED')
        (label, ClinicClock.day(a.startAt), toneColour(tone)),
    ];
    return Glass(
      radius: 26,
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('History', style: AtriaType.display(size: 15, weight: FontWeight.w600).copyWith(letterSpacing: 0)),
          const SizedBox(height: 12),
          for (final (what, at, colour) in entries)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Row(
                children: [
                  Container(
                    width: 12,
                    height: 12,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(color: colour, width: 3),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          what,
                          style: AtriaType.body(
                            size: 13.5,
                            weight: FontWeight.w700,
                            color: AtriaColors.ink900,
                            height: 1.3,
                          ),
                        ),
                        Text(at, style: AtriaType.body(size: 12, color: AtriaColors.inkSoft, height: 1.3)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// The next free times with the same clinician, to take one: a disrupted
/// visit's new time (FR-VIS-06) or a move the patient asks for.
class NewTimeOffer extends StatefulWidget {
  const NewTimeOffer({super.key, required this.appointment, required this.store, this.move = false});
  final Appointment appointment;
  final PatientStore store;
  final bool move;

  @override
  State<NewTimeOffer> createState() => _NewTimeOfferState();
}

class _NewTimeOfferState extends State<NewTimeOffer> {
  List<DateTime>? offers;
  DateTime? busy;
  String? failed;

  @override
  void initState() {
    super.initState();
    final a = widget.appointment;
    final from = ClinicClock.isoDate(DateTime.now());
    final to = ClinicClock.isoDate(DateTime.now().add(const Duration(days: 6)));
    widget.store.api
        .get(
          '/clinicians/${Uri.encodeComponent(a.clinicianId ?? '')}/slots?from=$from&to=$to&typeId=${Uri.encodeComponent(a.typeId)}',
        )
        .then((found) {
          final days = (found['days'] as Map? ?? const {});
          final keys = days.keys.map((k) => '$k').toList()..sort();
          final all = [
            for (final k in keys)
              for (final s in (days[k] as List? ?? const [])) DateTime.parse((s as Map)['startAt'] as String),
          ].where((t) => t != a.startAt).take(6).toList();
          if (mounted) setState(() => offers = all);
        })
        .catchError((Object _) {
          if (mounted) setState(() => offers = []);
        });
  }

  Future<void> take(DateTime slot) async {
    setState(() {
      busy = slot;
      failed = null;
    });
    try {
      await widget.store.api.send('POST', '/appointments/${widget.appointment.id}/reschedule', {
        'startAt': slot.toUtc().toIso8601String().replaceFirst('.000', ''),
      });
      await widget.store.reload();
      if (mounted && widget.move) Navigator.of(context).pop();
    } on ApiError {
      if (mounted) {
        setState(() {
          failed = 'That time was just taken. Choose another.';
          busy = null;
          offers = offers?.where((o) => o != slot).toList();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final a = widget.appointment;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (widget.move)
          Text('Move this visit', style: AtriaType.display(size: 20))
        else
          Notice(
            'Your clinician can no longer see you at ${ClinicClock.time(a.startAt)}. Choose a new time below; '
            "please don't come in at the old one.",
            tone: NoticeTone.error,
          ),
        const SizedBox(height: 12),
        if (widget.move)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Text(
              'The next free times with the same clinician. Your reminder moves with it.',
              style: AtriaType.body(color: AtriaColors.inkMuted),
            ),
          ),
        if (offers == null)
          const Center(
            child: Padding(
              padding: EdgeInsets.all(20),
              child: LoadingIndicator(label: "Finding times"),
            ),
          )
        else if (offers!.isEmpty)
          Text('No free times this week with the same clinician.', style: AtriaType.body(color: AtriaColors.inkMuted))
        else
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              for (final slot in offers!)
                SizedBox(
                  width: 150,
                  child: Glass(
                    radius: 16,
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                    semanticLabel: 'Move to ${ClinicClock.day(slot)} at ${ClinicClock.time(slot)}',
                    onTap: busy == null ? () => take(slot) : null,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          ClinicClock.day(slot),
                          style: AtriaType.body(size: 12, color: AtriaColors.inkSoft, height: 1.3),
                        ),
                        Text(
                          busy == slot ? 'Moving' : ClinicClock.time(slot),
                          style: AtriaType.display(size: 18, weight: FontWeight.w600).copyWith(letterSpacing: 0),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        if (failed != null) ...[const SizedBox(height: 12), Notice(failed!, tone: NoticeTone.error)],
      ],
    );
  }
}

const _reasons = ['Feeling better', 'Schedule clash', 'Cost', 'Booked elsewhere', 'Other'];

/// "Mobile · Cancel visit" (Figma 37:2), as a sheet over the visit: the
/// reason, whether it falls inside the cancellation window, and what cancelling
/// records against the fee (FR-VIS-03, FR-MSR-06).
Future<void> cancelVisit(BuildContext context, Appointment a, PatientData data, PatientStore store) async {
  final said = await showModalBottomSheet<String>(
    useRootNavigator: true,
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    backgroundColor: const Color(0xFFF7FAFF),
    barrierColor: const Color(0x590B1D45),
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(34))),
    builder: (_) => _CancelSheet(appointment: a, data: data, store: store),
  );
  if (said != null && context.mounted) {
    say(context, said);
    if (GoRouterState.of(context).matchedLocation != '/visits') context.go('/visits');
  }
}

class _CancelSheet extends StatefulWidget {
  const _CancelSheet({required this.appointment, required this.data, required this.store});
  final Appointment appointment;
  final PatientData data;
  final PatientStore store;

  @override
  State<_CancelSheet> createState() => _CancelSheetState();
}

class _CancelSheetState extends State<_CancelSheet> {
  String? reason;

  /// "Other" asks in words, as every cancellation form on the web does.
  final other = TextEditingController();

  @override
  void dispose() {
    other.dispose();
    super.dispose();
  }

  bool busy = false;
  String? failure;
  Map<String, dynamic>? preview;

  @override
  void initState() {
    super.initState();
    widget.store.api
        .get('/appointments/${widget.appointment.id}')
        .then((found) {
          if (mounted) setState(() => preview = found['cancellationPreview'] as Map<String, dynamic>?);
        })
        .catchError((Object _) {});
  }

  Future<void> cancel() async {
    setState(() {
      busy = true;
      failure = null;
    });
    final a = widget.appointment;
    try {
      final said = reason == 'Other' && other.text.trim().isNotEmpty ? 'Other: ${other.text.trim()}' : reason;
      final result = await widget.store.api.send('DELETE', '/appointments/${a.id}', {'reason': ?said});
      await widget.store.reload();
      if (!mounted) return;
      Navigator.of(context).pop(
        result['outcome'] == 'CANCELLED_LATE'
            ? 'Visit ${a.reference} cancelled. It was inside the cancellation window, so it is recorded as late.'
            : 'Visit ${a.reference} cancelled. The time is free for someone else, and your reminder is removed.',
      );
    } on ApiError catch (e) {
      setState(() {
        failure = e.message;
        busy = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final a = widget.appointment;
    final clinician = widget.data.clinicianOf(a);
    final clinic = widget.data.clinicOf(a);
    final away = a.startAt.difference(DateTime.now());
    final late = preview != null ? preview!['entitlement'] != 'FULL' : away.inHours < 24;
    final awayText = away.inHours >= 48 ? '${(away.inHours / 24).round()} days' : '${away.inHours.clamp(1, 999)} hours';
    final entitlement = (preview?['entitlement'] as String?) ?? (late ? 'PARTIAL' : 'FULL');
    final amount = preview?['amountMinor'] as int?;
    final noteColour = late ? AtriaColors.cancelled : AtriaColors.awaiting;

    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(22, 4, 22, 22),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 56,
              height: 56,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                gradient: cssGradient(145, const [Color(0xFFE8606F), Color(0xFFC33C4E)]),
                borderRadius: BorderRadius.circular(19),
                boxShadow: const [BoxShadow(offset: Offset(0, 10), blurRadius: 22, color: Color(0x4DC8384A))],
              ),
              child: const AtriaIcon('close', size: 22, color: Colors.white, stroke: 2.4),
            ),
            const SizedBox(height: 16),
            Text(
              a.sessionId != null ? 'Give up your place?' : 'Cancel this visit?',
              style: AtriaType.display(size: 23),
            ),
            const SizedBox(height: 8),
            Text(
              'The slot goes back to the clinic straight away, and your reminder is deleted.',
              style: AtriaType.body(size: 14, color: const Color(0xFF54658A)),
            ),
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: const Color(0xFFF2F6FE),
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: AtriaColors.lineHairline, width: 1.5),
              ),
              child: Row(
                children: [
                  Container(
                    width: 42,
                    height: 42,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(gradient: accentGradient(), borderRadius: BorderRadius.circular(14)),
                    // A queue place has no clinician until the patient is called.
                    child: clinician == null
                        ? const AtriaIcon('stethoscope', size: 19, color: Colors.white)
                        : Text(
                            initials(clinician.givenName, clinician.familyName),
                            style: AtriaType.display(size: 14, weight: FontWeight.w600, color: Colors.white),
                          ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${clinician?.name ?? (a.sessionId != null ? 'General consultation' : 'Your visit')} · ${ClinicClock.time(a.startAt)}',
                          style: AtriaType.body(
                            size: 14,
                            weight: FontWeight.w700,
                            color: AtriaColors.inkPrimary,
                            height: 1.3,
                          ),
                        ),
                        Text(
                          [ClinicClock.day(a.startAt), clinic?.name].whereType<String>().join(' · '),
                          style: AtriaType.body(size: 12, color: AtriaColors.inkSoft, height: 1.3),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 18),
            Text(
              'REASON (OPTIONAL)',
              style: AtriaType.body(
                size: 11.5,
                weight: FontWeight.w700,
                color: AtriaColors.inkMuted,
              ).copyWith(letterSpacing: .8),
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final r in _reasons)
                  Semantics(
                    button: true,
                    selected: reason == r,
                    child: Pressable(
                      onTap: () => setState(() => reason = reason == r ? null : r),
                      radius: 16,
                      ink: AtriaColors.blue700,
                      builder: (context, _) => AnimatedContainer(
                        duration: AtriaMotion.spatialFastDuration,
                        curve: AtriaMotion.spatialFast,
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                        decoration: BoxDecoration(
                          color: reason == r ? AtriaColors.blue600 : Colors.white,
                          borderRadius: BorderRadius.circular(reason == r ? 18 : 14),
                          border: Border.all(
                            color: reason == r ? AtriaColors.blue600 : AtriaColors.lineHairline,
                            width: 1.5,
                          ),
                        ),
                        child: Text(
                          r,
                          style: AtriaType.body(
                            size: 13,
                            weight: FontWeight.w600,
                            color: reason == r ? Colors.white : AtriaColors.ink800,
                            height: 1.2,
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
            // Choosing Other opens a line to say why (2026-09-28).
            AnimatedSize(
              duration: AtriaMotion.spatialDefaultDuration,
              curve: AtriaMotion.spatialDefault,
              child: reason == 'Other'
                  ? Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: TextField(
                        onTapOutside: (_) => FocusManager.instance.primaryFocus?.unfocus(),
                        controller: other,
                        autofocus: true,
                        minLines: 2,
                        maxLines: 3,
                        maxLength: 200,
                        textCapitalization: TextCapitalization.sentences,
                        style: AtriaType.body(size: 14, color: AtriaColors.inkPrimary),
                        decoration: InputDecoration(
                          hintText: 'Tell the clinic why, in a few words',
                          hintStyle: AtriaType.body(size: 14, color: const Color(0xFF9AA9C4)),
                          filled: true,
                          fillColor: Colors.white,
                          counterText: '',
                          contentPadding: const EdgeInsets.all(14),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(16),
                            borderSide: const BorderSide(color: AtriaColors.lineHairline, width: 1.5),
                          ),
                          focusedBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(16),
                            borderSide: const BorderSide(color: AtriaColors.blue500, width: 1.5),
                          ),
                        ),
                      ),
                    )
                  : const SizedBox(width: double.infinity),
            ),
            const SizedBox(height: 18),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: noteColour.withValues(alpha: .12),
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: noteColour.withValues(alpha: .6)),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  AtriaIcon('alert', size: 15, color: late ? AtriaColors.cancelledInk : AtriaColors.awaitingInk),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      late
                          ? 'This visit is $awayText away, inside the 24 hour cancellation window, so it will be recorded as a late cancellation.'
                          : 'Cancelling inside 24 hours of a visit is recorded by the clinic. This one is $awayText away, so nothing is flagged.',
                      style: AtriaType.body(
                        size: 12.5,
                        color: late ? AtriaColors.cancelledInk : AtriaColors.awaitingInk,
                        height: 1.45,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            Text(
              '${refundWords(entitlement, amount)} Nothing is charged or paid through Atria.',
              style: AtriaType.body(size: 12, color: AtriaColors.inkMuted, height: 1.4),
            ),
            if (failure != null) ...[const SizedBox(height: 12), Notice(failure!, tone: NoticeTone.error)],
            const SizedBox(height: 18),
            Row(
              children: [
                Expanded(
                  child: SecondaryButton(label: 'Keep it', onPressed: busy ? null : () => Navigator.of(context).pop()),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: PressableSurface(
                    gradient: cssGradient(160, const [Color(0xFFE8606F), Color(0xFFC33C4E)]),
                    shadow: const BoxShadow(offset: Offset(0, 10), blurRadius: 22, color: Color(0x4DC8384A)),
                    radius: 19,
                    height: 56,
                    ink: Colors.white,
                    semanticLabel: 'Cancel visit',
                    onTap: busy ? null : cancel,
                    child: busy
                        ? const LoadingIndicator(size: 22, color: Colors.white, label: 'Cancelling')
                        : Text(
                            'Cancel visit',
                            style: AtriaType.body(size: 14.5, weight: FontWeight.w600, color: Colors.white),
                          ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// A procedure asked for before requests were withdrawn (ADR 0026): closed,
/// whether or not the unit answered, with a way to see a doctor instead.
class _RequestCard extends StatelessWidget {
  const _RequestCard({required this.appointment, this.unit});
  final Appointment appointment;
  final String? unit;

  @override
  Widget build(BuildContext context) {
    final declined = appointment.state == 'DECLINED';
    final tone = declined ? AtriaColors.cancelledInk : AtriaColors.inkSoft;
    return Glass(
      radius: 26,
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Your request', style: AtriaType.display(size: 16, weight: FontWeight.w600)),
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: tone.withValues(alpha: .08), borderRadius: BorderRadius.circular(16)),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                AtriaIcon(declined ? 'alert' : 'clock', size: 16, color: tone),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    declined
                        ? '${appointment.declineReason ?? 'The unit could not schedule this.'} '
                              'A doctor can talk it through with you.'
                        : 'No time was set for this, and procedures are no longer asked for here. '
                              'See a doctor: if you need it, the hospital books it for you.',
                    style: AtriaType.body(size: 13, color: AtriaColors.ink800, height: 1.4),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          Text(
            'UNIT',
            style: AtriaType.body(size: 10.5, weight: FontWeight.w700, color: AtriaColors.inkMuted),
          ),
          const SizedBox(height: 2),
          Text(unit ?? 'Not listed', style: AtriaType.body(size: 14, weight: FontWeight.w600)),
          const SizedBox(height: 10),
          Text(
            'WHAT YOU WROTE',
            style: AtriaType.body(size: 10.5, weight: FontWeight.w700, color: AtriaColors.inkMuted),
          ),
          const SizedBox(height: 2),
          Text(
            (appointment.requestNote ?? '').trim().isEmpty ? 'Nothing added' : appointment.requestNote!,
            style: AtriaType.body(size: 14, color: AtriaColors.ink800),
          ),
          const SizedBox(height: 16),
          PrimaryButton(label: 'See a doctor', onPressed: () => context.push('/queue')),
        ],
      ),
    );
  }
}

/// What cancelling records, in the patient's words, as the web says it (FR-MSR-06).
/// A record, never money moved (FR-MSR-07).
String refundWords(String? entitlement, int? amount) {
  final grouped = amount?.toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');
  final fee = grouped != null ? 'the visit fee of $grouped XAF' : 'the visit fee';
  switch (entitlement) {
    case 'PARTIAL':
      return 'Partial refund: cancelling this late, part of $fee is recorded as owed.';
    case 'NONE':
      return 'No refund: $fee is recorded as owed.';
    default:
      return 'Full refund: $fee is recorded as not owed.';
  }
}
