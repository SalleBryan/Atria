import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/booking.dart';
import '../patient/care_search.dart';
import '../patient/data.dart';
import '../patient/queue_today.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/filters.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/search.dart';
import '../ui/widgets.dart' show Rise;
import 'book_doctor.dart';
import 'join_queue.dart';

/// Doctors on one page before the rest are paged.
const _rows = 50;

/// Find care: who a patient can see (FR-DIR-01, FR-DIR-07, FR-BKG-09), as
/// web/src/patient/FindCare.tsx has it.
///
/// It starts with "See a doctor", the general line for somebody who does not
/// know which specialist they need, and every specialist is a card of their
/// own with their next free time. Nothing scores them, and the order is the
/// directory's. On a phone a doctor opens as a page; on a tablet the booking
/// stands beside the list, and opens on the general line so no specialist is
/// put forward for no reason.
class FindCareScreen extends StatefulWidget {
  const FindCareScreen({
    super.key,
    required this.store,
    this.query = '',
    this.clinician,
    this.specialty,
    this.clinic,
    this.language,
    this.phoneTexts = true,
  });
  final PatientStore store;
  final String query;

  /// The doctor a link asks for.
  final String? clinician;

  /// Narrowed on arrival, as a search suggestion or a link from Home asks.
  final String? specialty;
  final String? clinic;
  final String? language;

  /// Whether this patient has a phone number to be texted on.
  final bool phoneTexts;

  @override
  State<FindCareScreen> createState() => _FindCareScreenState();
}

class _FindCareScreenState extends State<FindCareScreen> {
  late final search = TextEditingController(text: widget.query);
  late String? specialty = widget.specialty;
  late String? clinicId = widget.clinic;
  late String? language = widget.language;
  int page = 0;
  final more = GlobalKey();
  final sessions = QueueSessions();
  late final free = _NextFree(widget.store.api);

  /// The doctor open beside the list, on a tablet.
  late String? open = widget.clinician;

  @override
  void initState() {
    super.initState();
    search.addListener(_searched);
    widget.store.addListener(_read);
    _read();
    _follow();
  }

  // Find care stays alive in its tab, so a new link narrows the page that is
  // already there.
  @override
  void didUpdateWidget(FindCareScreen old) {
    super.didUpdateWidget(old);
    if (old.specialty != widget.specialty || old.clinic != widget.clinic || old.language != widget.language) {
      specialty = widget.specialty;
      clinicId = widget.clinic;
      language = widget.language;
      page = 0;
    }
    if (old.query != widget.query) search.text = widget.query;
    if (old.clinician != widget.clinician) {
      open = widget.clinician;
      _follow();
    }
  }

  @override
  void dispose() {
    widget.store.removeListener(_read);
    search.dispose();
    sessions.dispose();
    free.dispose();
    super.dispose();
  }

  void _searched() => setState(() => page = 0);

  void _read() {
    if (widget.store.state case DataReady(:final data)) unawaited(sessions.read(widget.store.api, queueUnits(data)));
  }

  /// A link that names a doctor opens them as a page on a phone. One who
  /// takes no bookings is said so on the list instead.
  void _follow() => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (!mounted || widget.clinician == null || context.isTablet) return;
    final state = widget.store.state;
    if (state is DataReady && !state.data.bookable.any((c) => c.id == widget.clinician)) return;
    context.go('/find-care/${Uri.encodeComponent(widget.clinician!)}');
  });

  void clear() {
    setState(() {
      specialty = clinicId = language = null;
      page = 0;
    });
    search.clear();
  }

  void show(String id) {
    if (context.isTablet) {
      setState(() => open = id);
    } else {
      context.go('/find-care/${Uri.encodeComponent(id)}');
    }
  }

  bool get narrowed => search.text.trim().isNotEmpty || specialty != null || clinicId != null || language != null;

  /// The doctors the search and every filter leave, read afresh each time
  /// (the filter menu counts with it while it is open).
  List<Clinician> matching(PatientData data) {
    final words = search.text.trim();
    String? unit(Clinician c) => data.clinics.where((u) => u.id == c.clinicId).firstOrNull?.name;
    return [
      for (final c in data.bookable)
        if ((specialty == null || c.specialty == specialty) &&
            (clinicId == null || c.clinicId == clinicId) &&
            (language == null || c.languages.contains(language)) &&
            // The same forgiving match the suggestions use, so a slip in the spelling still finds them.
            (words.isEmpty || rank([c.givenName, c.familyName, c.specialty, unit(c)].nonNulls.join(' '), words) > 0))
          c,
    ];
  }

  Future<void> _filters(PatientData data, CareChoices choices) => showFilterMenu(
    context,
    title: tr('Filter doctors'),
    anchor: more,
    results: () => switch (matching(data).length) {
      1 => tr('Show 1 doctor'),
      final n => tr('Show {0} doctors', [n]),
    },
    onClear: () => setState(() => specialty = clinicId = language = null),
    sections: () => [
      FilterSection(
        id: 'specialty',
        label: tr('Specialty'),
        options: choices.specialties,
        value: specialty,
        onChange: (v) => setState(() => specialty = v),
      ),
      FilterSection(
        id: 'unit',
        label: tr('Unit'),
        allLabel: tr('All units'),
        options: choices.clinics,
        value: clinicId,
        onChange: (v) => setState(() => clinicId = v),
      ),
      FilterSection(
        id: 'language',
        label: tr('Speaks'),
        allLabel: tr('Any language'),
        options: choices.languages,
        value: language,
        onChange: (v) => setState(() => language = v),
      ),
    ],
  );

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([widget.store, sessions]),
    builder: (context, _) {
      final tablet = context.isTablet;
      final side = tablet ? 28.0 : 16.0;
      Widget page(List<Widget> children) => RefreshIndicator(
        color: context.look.next,
        onRefresh: () async {
          free.forget();
          await widget.store.reload(quiet: true);
        },
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 18, tablet ? 12 : side, tablet ? 40 : 120),
          children: [
            Padding(
              padding: const EdgeInsets.only(left: 4, bottom: 14),
              child: Semantics(header: true, child: Text(tr('Find care'), style: Words.title(context.look.title))),
            ),
            ...children,
          ],
        ),
      );
      return switch (widget.store.state) {
        DataLoading() => page([CareLoading(tr('Loading doctors'), height: 420)]),
        DataFailed(:final message) => page([
          CareEmpty(
            icon: 'alert',
            title: tr('The doctors could not be read'),
            line: message,
            action: tr('Try again'),
            onAction: () => unawaited(widget.store.reload()),
          ),
        ]),
        DataReady(:final data) => tablet ? _beside(data, page) : page(_list(data)),
      };
    },
  );

  /// The list, and the booking beside it.
  Widget _beside(PatientData data, Widget Function(List<Widget>) page) {
    final units = queueUnits(data);
    final doctor =
        data.bookable.where((c) => c.id == open).firstOrNull ?? (units.isEmpty ? data.bookable.firstOrNull : null);
    return LayoutBuilder(
      builder: (context, box) => Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: (box.maxWidth * .4).clamp(300.0, 410.0),
            child: page(_list(data, doctor: doctor)),
          ),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(top: 20),
              child: doctor != null
                  ? BookDoctor(key: ValueKey(doctor.id), clinician: doctor, data: data, store: widget.store)
                  : JoinQueue(
                      key: const ValueKey('queue'),
                      data: data,
                      store: widget.store,
                      sessions: sessions,
                      phoneTexts: widget.phoneTexts,
                    ),
            ),
          ),
        ],
      ),
    );
  }

  List<Widget> _list(PatientData data, {Clinician? doctor}) {
    final tablet = context.isTablet;
    final units = queueUnits(data);
    final choices = careChoices(data.bookable, data.clinics);
    final listed = matching(data);
    final pages = Pages(listed, _rows, page);
    final link = widget.clinician;
    final lost = link == null || data.bookable.any((c) => c.id == link)
        ? null
        : data.clinicians.where((c) => c.id == link).firstOrNull;
    final gone = link != null && lost == null && !data.bookable.any((c) => c.id == link);

    if (data.bookable.isEmpty) {
      return [
        if (units.isNotEmpty) ...[_general(units, tablet), const SizedBox(height: 18)],
        CareEmpty(
          icon: 'stethoscope',
          title: tr('No specialists yet'),
          line: tr('The doctors you can book are listed here once the hospital adds them.'),
        ),
      ];
    }
    return [
      SearchSuggest(
        controller: search,
        placeholder: tr('Doctor, specialty or unit'),
        groups: careSuggestions(
          data.bookable,
          data.clinics,
          choices,
          clinician: (id) {
            clear();
            show(id);
          },
          specialty: (name) {
            search.clear();
            setState(() => specialty = name);
          },
          clinic: (id) {
            search.clear();
            setState(() => clinicId = id);
          },
          language: (code) {
            search.clear();
            setState(() => language = code);
          },
        ),
      ),
      const SizedBox(height: 12),
      ChipRow(
        options: choices.specialties,
        value: specialty,
        onChange: (v) => setState(() {
          specialty = v;
          page = 0;
        }),
        moreKey: more,
        onMore: () => unawaited(_filters(data, choices)),
        moreActive: [clinicId, language].nonNulls.length,
        moreAlways: true,
      ),
      if (lost != null || gone) ...[
        const SizedBox(height: 14),
        CareNotice(
          lost != null
              ? tr('{0} does not take bookings here. Choose another doctor, or see a doctor in the queue.', [lost.name])
              : tr('The doctor in that link does not take bookings here any more. Choose another below.'),
        ),
      ],
      // Somebody who is searching has a doctor in mind: their results come first.
      if (units.isNotEmpty && !narrowed) ...[
        const SizedBox(height: 16),
        Rise(child: _general(units, tablet, on: tablet && doctor == null)),
      ],
      if (listed.isNotEmpty) ...[
        const SizedBox(height: 22),
        CarePart(tr('Book a specialist')),
        const SizedBox(height: 10),
        for (final (i, c) in pages.shown.indexed) ...[
          if (i > 0) const SizedBox(height: 12),
          Rise(
            key: ValueKey(c.id),
            index: i + 1,
            child: _DoctorCard(
              clinician: c,
              unit: data.clinics.where((u) => u.id == c.clinicId).firstOrNull?.name,
              type: specialistTypes(data.types, c.clinicId).firstOrNull,
              free: free,
              on: tablet && c == doctor,
              onTap: () => show(c.id),
            ),
          ),
        ],
      ] else ...[
        const SizedBox(height: 18),
        CareEmpty(
          icon: 'search',
          title: tr('No doctor matches'),
          line: tr('Try another name or specialty, or clear the search.'),
          action: tr('Clear search and filters'),
          onAction: clear,
        ),
      ],
      if (listed.length > _rows) ...[
        const SizedBox(height: 12),
        Pager.of(
          pages,
          noun: 'doctors',
          onPrevious: () => setState(() => page = pages.page - 1),
          onNext: () => setState(() => page = pages.page + 1),
        ),
      ],
    ];
  }

  Widget _general(List<Clinic> units, bool tablet, {bool on = false}) => _GeneralCard(
    sessions: sessions,
    on: on,
    onTap: () {
      if (tablet) {
        setState(() => open = null);
      } else {
        unawaited(context.push('/queue'));
      }
    },
  );
}

/// A card in the list: a shape, what it is, and the arrow to it. [on] is the
/// one open beside the list.
class _Card extends StatelessWidget {
  const _Card({
    required this.face,
    required this.name,
    required this.where,
    required this.says,
    required this.saysColor,
    required this.onTap,
    this.soft = false,
    this.on = false,
  });
  final CareFace face;
  final String name;
  final String where;

  /// When there is something to come to, said beside a clock; null, nothing is claimed.
  final String? says;
  final Color saysColor;
  final VoidCallback onTap;
  final bool soft;
  final bool on;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final quiet = soft ? look.navy : look.detail;
    return Semantics(
      selected: on,
      child: DecoratedBox(
        position: DecorationPosition.foreground,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(28),
          border: Border.all(color: on ? look.nextInk : Colors.transparent, width: 2.5),
        ),
        child: CareCard(
          color: soft ? look.soft : null,
          lifted: !soft,
          onTap: onTap,
          semanticLabel: [name, where, ?says].where((s) => s.isNotEmpty).join(', '),
          padding: const EdgeInsets.fromLTRB(14, 14, 12, 14),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 64),
            child: Row(
              children: [
                face,
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(name, style: Words.name(look.title, weight: 700)),
                      if (where.isNotEmpty) ...[const SizedBox(height: 2), Text(where, style: Words.detail(quiet))],
                      if (says != null) ...[
                        const SizedBox(height: 4),
                        AnimatedSwitcher(
                          duration: AtriaMotion.effectsDefaultDuration,
                          child: Row(
                            key: ValueKey(says),
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Padding(
                                padding: const EdgeInsets.only(top: 2),
                                child: AtriaIcon('clock', size: 15, color: saysColor),
                              ),
                              const SizedBox(width: 6),
                              Expanded(child: Text(says!, style: Words.detail(saysColor, weight: 600))),
                            ],
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                AtriaIcon('chevronRight', size: 18, color: quiet),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The general line, and when it has a place. It says only what the sessions
/// say: unread, nothing about places.
class _GeneralCard extends StatelessWidget {
  const _GeneralCard({required this.sessions, required this.onTap, required this.on});
  final QueueSessions sessions;
  final VoidCallback onTap;
  final bool on;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final found = sessions.found;
    final next = nextPlaces(found ?? const []);
    final String? says;
    if (found == null) {
      says = sessions.failed ? null : tr('Checking for places');
    } else if (next != null) {
      says = tr('Next places {0}, {1}', [dayWord(next.day), next.partWord]);
    } else {
      says = found.isEmpty ? tr('No sessions yet') : tr('No places left for now');
    }
    return _Card(
      soft: true,
      on: on,
      face: CareFace(icon: 'users', fill: look.next, ink: look.onNext),
      name: tr('See a doctor'),
      where: tr('Not sure who to see? Start here'),
      says: says,
      saysColor: look.onSoft,
      onTap: onTap,
    );
  }
}

/// Each doctor's first free time in the week ahead, asked for once their card
/// comes into sight: a hospital can have fifty doctors.
class _NextFree extends ChangeNotifier {
  _NextFree(this.api);
  final Api api;
  final _known = <String, DateTime?>{};
  final _asked = <String>{};
  final _unread = <String>{};
  bool _gone = false;

  bool knows(String id) => _known.containsKey(id);
  bool unread(String id) => _unread.contains(id);
  DateTime? at(String id) => _known[id];

  Future<void> ask(String id, String typeId) async {
    if (!_asked.add(id)) return;
    final today = ClinicClock.isoDate(DateTime.now());
    try {
      final days = await freeDays(api, id, typeId, today, ClinicClock.shiftDate(today, 6));
      final all = [for (final times in days.values) ...times]..sort();
      _known[id] = all.firstOrNull;
    } on ApiError {
      _unread.add(id);
    }
    if (!_gone) notifyListeners();
  }

  /// Read afresh when the list is pulled down.
  void forget() {
    _known.clear();
    _asked.clear();
    _unread.clear();
    if (!_gone) notifyListeners();
  }

  @override
  void dispose() {
    _gone = true;
    super.dispose();
  }
}

/// One doctor: who they are and their next free time. Nothing scores them (FR-DIR-07).
class _DoctorCard extends StatelessWidget {
  const _DoctorCard({
    required this.clinician,
    required this.unit,
    required this.type,
    required this.free,
    required this.on,
    required this.onTap,
  });
  final Clinician clinician;
  final String? unit;
  final AppointmentType? type;
  final _NextFree free;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: free,
    builder: (context, _) {
      final look = context.look;
      final id = clinician.id;
      if (type != null) scheduleMicrotask(() => unawaited(free.ask(id, type!.id)));
      final next = free.at(id);
      final String? says;
      if (free.unread(id)) {
        says = null;
      } else if (!free.knows(id)) {
        says = tr('Checking times');
      } else {
        says = next == null
            ? tr('Nothing free this week')
            : tr('Next free {0}, {1}', [dayWord(next), ClinicClock.time(next)]);
      }
      return _Card(
        on: on,
        face: CareFace(words: initials(clinician.givenName, clinician.familyName)),
        name: clinician.name,
        where: [clinician.specialty, unit].nonNulls.where((s) => s.isNotEmpty).join(' · '),
        says: says,
        saysColor: free.knows(id) && next == null ? look.detail : look.good,
        onTap: onTap,
      );
    },
  );
}
