import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/answers.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/filters.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/search.dart';
import '../ui/widgets.dart';
import 'visit.dart';

/// Visits on one page before the rest are paged, and before a search is worth its room.
const _rows = 50;
const _searchFrom = 8;

/// My visits: what waits for an answer, what is coming up and what is over
/// (FR-VIS-01), as web/src/patient/Visits.tsx has it on a phone.
///
/// Each visit is its own card, and the one that waits for the patient comes
/// first, whatever its date. Searching and filtering are offered once there
/// are enough visits to look through. On a tablet the visit chosen is read
/// beside the list, the first of them until somebody chooses.
class VisitsScreen extends StatefulWidget {
  const VisitsScreen({
    super.key,
    required this.store,
    required this.me,
    this.past = false,
    this.open,
    this.cancel = false,
  });
  final PatientStore store;
  final Me? me;
  final bool past;

  /// The visit a link leads to, on a tablet.
  final String? open;
  final bool cancel;

  @override
  State<VisitsScreen> createState() => _VisitsScreenState();
}

class _VisitsScreenState extends State<VisitsScreen> {
  late bool showPast = widget.past;
  late String? chosen = widget.open;

  /// The list was turned to where the visit of a link is.
  bool _turned = false;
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
    if (old.open != widget.open && widget.open != null) {
      clear();
      chosen = widget.open;
      _turned = false;
    }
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
    setState(() {
      showPast = tab == 1;
      chosen = null;
    });
  }

  /// Which list a visit is in, so a link to it turns to that list.
  bool _isPast(String id) {
    final state = widget.store.state;
    if (state is! DataReady) return widget.past;
    final visit = state.data.appointments.where((a) => a.id == id).firstOrNull;
    return visit != null &&
        !upcoming(state.data.appointments).contains(visit) &&
        askOf(visit, state.data.typeOf(visit)) == null;
  }

  void _open(Appointment visit) =>
      context.isTablet ? setState(() => chosen = visit.id) : context.go('/visits/${visit.id}');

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
              hint: o.count == 1 ? tr('1 visit') : tr('{0} visits', [o.count]),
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
      final state = widget.store.state;
      if (!context.isTablet) return _list(state, beside: null);
      // The first of what the list shows, until one is chosen.
      final data = state is DataReady ? state.data : null;
      if (data != null && chosen != null && !_turned) showPast = _isPast(chosen!);
      _turned |= data != null;
      final open = data == null
          ? null
          : data.appointments.where((a) => a.id == chosen).firstOrNull ?? _inTab(data).inTab.firstOrNull;
      if (open == null) return _list(state, beside: null);
      return LayoutBuilder(
        builder: (context, box) => Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              width: (box.maxWidth * .4).clamp(272.0, 400.0),
              child: _list(state, beside: open),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.only(top: 18, right: 20),
                child: VisitPane(
                  key: ValueKey(open.id),
                  id: open.id,
                  store: widget.store,
                  me: widget.me,
                  cancel: widget.cancel && open.id == widget.open,
                ),
              ),
            ),
          ],
        ),
      );
    },
  );

  /// The list, with the visit read [beside] it marked, or on its own.
  Widget _list(DataState state, {required Appointment? beside}) {
    final tablet = context.isTablet;
    final side = beside != null ? 18.0 : (tablet ? 28.0 : 16.0);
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
                    child: Semantics(
                      header: true,
                      child: Text(tr('My visits'), style: Words.title(context.look.title)),
                    ),
                  ),
                  ...switch (state) {
                    DataLoading() => [CareLoading(tr('Loading your visits'), height: 420)],
                    DataFailed(:final message) => [
                      const SizedBox(height: 8),
                      CareEmpty(
                        icon: 'alert',
                        title: tr('Your visits could not be read'),
                        line: message,
                        action: tr('Try again'),
                        onAction: () => unawaited(widget.store.reload()),
                      ),
                    ],
                    DataReady(:final data) => _content(data, beside?.id),
                  },
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// What the tab holds: the visits that wait for an answer first.
  ({List<Appointment> asking, List<Appointment> inTab}) _inTab(PatientData data) {
    final asking = data.appointments.where((a) => askOf(a, data.typeOf(a)) != null).toList()
      ..sort((a, b) => a.startAt.compareTo(b.startAt));
    return (
      asking: asking,
      inTab: showPast
          ? past(data.appointments).where((a) => !asking.contains(a)).toList()
          : [...asking, ...upcoming(data.appointments).where((a) => !asking.contains(a))],
    );
  }

  List<Widget> _content(PatientData data, String? beside) {
    final (:asking, :inTab) = _inTab(data);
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
          child: VisitItem(
            visit: visit,
            data: data,
            ask: askOf(visit, data.typeOf(visit)),
            on: visit.id == beside,
            onTap: () => _open(visit),
          ),
        );
      }
    }

    return [
      CareTabs(labels: [tr('Coming up'), tr('Past')], at: showPast ? 1 : 0, onPick: show),
      if (data.appointments.length >= _searchFrom) ...[
        const SizedBox(height: 12),
        SearchSuggest(
          controller: search,
          placeholder: tr('Doctor, specialty or reference'),
          groups: [
            _group('clinicians', tr('Doctors'), 'user', choices.clinicians, (id) => clinicianId = id),
            _group('specialties', tr('Specialties'), 'stethoscope', choices.specialties, (id) => specialty = id),
            _group('units', tr('Units'), 'building', choices.units, (id) => clinicId = id),
          ],
          trailing: CareIconButton(
            key: filterKey,
            'filter',
            label: filters == 0 ? tr('Filters') : tr('Filters, {0} set', [filters]),
            size: 44,
            iconSize: 17,
            fill: filters == 0 ? null : context.look.navy,
            color: filters == 0 ? null : context.look.card,
            onTap: () => unawaited(
              showFilterMenu(
                context,
                title: tr('Filter my visits'),
                anchor: filterKey,
                results: () => switch (matching(inTab, data).length) {
                  1 => tr('Show 1 visit'),
                  final n => tr('Show {0} visits', [n]),
                },
                onClear: clear,
                sections: () => [
                  FilterSection(
                    id: 'specialty',
                    label: tr('Specialty'),
                    options: choices.specialties,
                    value: specialty,
                    onChange: (v) => setState(() => specialty = v),
                  ),
                  FilterSection(
                    id: 'clinician',
                    label: tr('Doctor'),
                    allLabel: tr('Any doctor'),
                    options: choices.clinicians,
                    value: clinicianId,
                    onChange: (v) => setState(() => clinicianId = v),
                  ),
                  FilterSection(
                    id: 'unit',
                    label: tr('Unit'),
                    allLabel: tr('Any unit'),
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
        CarePart(tr('Needs your answer')),
        const SizedBox(height: 10),
        ...cards(asked),
        if (rest.isNotEmpty) ...[const SizedBox(height: 22), CarePart(tr('Coming up')), const SizedBox(height: 10)],
      ],
      ...cards(rest),
      if (inTab.isEmpty)
        Rise(
          child: showPast
              ? CareEmpty(
                  icon: 'clock',
                  title: tr('No past visits'),
                  line: tr('Visits you have been to, and any that were cancelled, are kept here.'),
                )
              : CareEmpty(
                  icon: 'calendar',
                  title: data.appointments.isEmpty ? tr('No visits yet') : tr('Nothing booked'),
                  line: data.appointments.isEmpty
                      ? tr('Book one and it shows here, with when to come and where to go.')
                      : tr('Your next visit shows here once you book it.'),
                  action: tr('Find care'),
                  onAction: () => context.go('/find-care'),
                ),
        )
      else if (shown.isEmpty)
        CareEmpty(
          icon: 'search',
          title: tr('No visit matches'),
          line: tr('Try another name or reference, or clear the search.'),
          action: tr('Clear search and filters'),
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
  const VisitItem({super.key, required this.visit, required this.data, required this.onTap, this.ask, this.on = false});
  final Appointment visit;
  final PatientData data;
  final Ask? ask;
  final VoidCallback onTap;

  /// Read beside the list.
  final bool on;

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
      color: asks == null ? null : look.waitGround,
      onTap: onTap,
      on: on ? (asks == null ? look.nextInk : look.waitMark) : null,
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
              fill: asks == null ? null : look.waitFill,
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
