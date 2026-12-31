import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/search.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'desk_notice.dart';
import 'family.dart';
import 'new_patient.dart';
import 'register.dart';
import 'visit.dart' show visitStanding;

/// People on one page before the rest are paged.
const _rows = 50;

/// The register (FR-STF-06; web: Patients.tsx): one search by name, mobile or
/// patient number, answered as the desk types, and a way to add somebody new.
/// Deleting, importing and restoring are an administrator's, on the web.
class PatientsScreen extends StatefulWidget {
  const PatientsScreen({super.key, required this.store});
  final StaffStore store;

  @override
  State<PatientsScreen> createState() => _PatientsScreenState();
}

class _PatientsScreenState extends State<PatientsScreen> {
  StaffStore get store => widget.store;
  late final search = RegisterSearch(store.api, everyone: true);
  final words = TextEditingController();
  final scroll = ScrollController();
  int page = 0;

  /// How many are on the register at all, from the last time it was listed whole.
  int? whole;

  void _drawn() => setState(() {
    if (search.found != null && search.of.isEmpty) whole = search.found!.length;
  });

  @override
  void initState() {
    super.initState();
    search.addListener(_drawn);
    store.addListener(_drawn);
  }

  @override
  void dispose() {
    store.removeListener(_drawn);
    search.dispose();
    words.dispose();
    scroll.dispose();
    super.dispose();
  }

  void _type(String text) {
    page = 0;
    search.type(text);
  }

  void _clear() {
    words.clear();
    _type('');
  }

  void _turn(int to) {
    setState(() => page = to);
    if (scroll.hasClients) scroll.jumpTo(0);
  }

  Future<void> _add() async {
    final books = store.books;
    final made = await newPatient(context, store.api, start: words.text, books: books);
    if (made == null || !mounted) return;
    final (:patient, :added, :book) = made;
    if (added) {
      unawaited(HapticFeedback.mediumImpact());
      say(context, tr('{0} is on the register as {1}.', [patient.name, patient.number]));
      search.again();
    }
    unawaited(context.push(book ? '/console/book?patient=${patient.id}' : '/console/patients/${patient.id}'));
  }

  Future<void> _sort() async {
    final picked = await pickCare<String>(
      context,
      title: tr('Sort by'),
      icon: 'listOrdered',
      value: search.order,
      options: [for (final MapEntry(:key, :value) in registerOrders.entries) (value: key, label: value, hint: null)],
    );
    if (picked == null) return;
    page = 0;
    search.sort(picked.value);
  }

  @override
  Widget build(BuildContext context) {
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;
    final isNew = whole == 0 && words.text.trim().isEmpty && search.failure == null;
    return RefreshIndicator(
      color: context.look.next,
      onRefresh: () async => search.again(),
      child: ListView(
        controller: scroll,
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 14, side, tablet ? 40 : 124),
        children: [
          StaffTop(tr('Patients'), tools: [AddButton(tr('New patient'), onTap: () => unawaited(_add()))]),
          if (!isNew) ...[
            const SizedBox(height: 8),
            SearchSuggest(
              controller: words,
              placeholder: tr('Name, mobile or patient number'),
              onChanged: _type,
              groups: const [],
            ),
          ],
          const SizedBox(height: 14),
          DayColumns(
            // Where there is room, the register as a whole stands beside who is on it.
            front: (beside) => [if (beside && !isNew && whole != null) _register()],
            list: (_) => isNew ? [_nobody()] : _list(),
          ),
        ],
      ),
    );
  }

  Widget _register() => CareStatement(
    eyebrow: tr('The register'),
    title: '$whole ${whole == 1 ? tr('patient') : tr('patients')}',
    facts: [Text(tr('Every search and every record opened is in the audit log.'), style: Words.body(quietOnStatement))],
    actions: [
      if (store.books)
        Expanded(
          child: CarePill(
            tr('Book a visit'),
            kind: PillKind.onStatement,
            icon: 'calendar',
            onTap: () => unawaited(context.push('/console/book')),
          ),
        ),
    ],
  );

  Widget _nobody() => CareEmpty(
    icon: 'users',
    title: tr('Patients will be listed here'),
    line: tr('Each one appears with their patient number, mobile and age.'),
    action: tr('New patient'),
    onAction: () => unawaited(_add()),
  );

  List<Widget> _list() {
    final look = context.look;
    if (search.failure != null) {
      return [
        CareEmpty(
          icon: 'users',
          title: tr('The register could not be loaded'),
          line: tr('Check your connection and try again.'),
          action: tr('Try again'),
          onAction: search.again,
        ),
      ];
    }
    if (search.tooShort) {
      return [
        CareEmpty(
          icon: 'search',
          title: tr('Type one more letter'),
          line: tr('A search starts at two letters or digits.'),
        ),
      ];
    }
    final found = search.found;
    if (found == null) return [CareLoading(tr('Loading the register'), height: 300)];
    if (found.isEmpty) {
      return [
        CareEmpty(
          icon: 'search',
          title: tr('Nobody matches "{0}"', [search.of]),
          line: tr('Check the spelling, or search by mobile number.'),
          action: tr('Add as a new patient'),
          onAction: () => unawaited(_add()),
        ),
        const SizedBox(height: 10),
        CarePill(tr('Clear the search'), kind: PillKind.soft, onTap: _clear),
      ];
    }
    final pages = Pages(found, _rows, page);
    return [
      Row(
        children: [
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(left: 4),
              child: Semantics(
                liveRegion: true,
                child: Text(
                  search.more
                      ? tr('The first {0}. Type more to narrow it.', [found.length])
                      : '${found.length} ${found.length == 1 ? tr('patient') : tr('patients')}',
                  style: Words.body(look.detail),
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Align(
              alignment: Alignment.centerRight,
              child: CarePicked(
                words: registerOrders[search.order]!,
                hint: tr('Choose another order'),
                onTap: () => unawaited(_sort()),
              ),
            ),
          ),
        ],
      ),
      const SizedBox(height: 4),
      for (final (i, p) in pages.shown.indexed) ...[
        if (i > 0) const SizedBox(height: 10),
        Rise(
          key: ValueKey(p.id),
          index: i < 8 ? 1 + i ~/ 2 : 4,
          child: PersonRow(p, inCard: false, onTap: () => unawaited(context.push('/console/patients/${p.id}'))),
        ),
      ],
      if (pages.pages > 1)
        Pager.of(
          pages,
          noun: tr('patients'),
          onPrevious: () => _turn(pages.page - 1),
          onNext: () => _turn(pages.page + 1),
        ),
    ];
  }
}

const _hereNow = ['ARRIVED', 'IN_CONSULTATION'];

/// A patient's visits as their record shows them: coming ones nearest first,
/// with whoever is here now, and the rest latest first.
({List<Appointment> coming, List<Appointment> history}) visitsOf(List<Appointment> visits, [DateTime? now]) {
  final at = now ?? DateTime.now();
  bool open(Appointment v) => _hereNow.contains(v.state) || (scheduledStates.contains(v.state) && v.endAt.isAfter(at));
  return (
    coming: visits.where(open).toList()..sort((a, b) => a.startAt.compareTo(b.startAt)),
    history: visits.where((v) => !open(v)).toList()..sort((a, b) => b.startAt.compareTo(a.startAt)),
  );
}

enum _Show { coming, history, details }

/// A patient's record (FR-STF-07; web: PatientRecordPage): who they are, what
/// has been proven, whose care they are in, and the visits the reader's role
/// may see. What they write ahead of a visit is never here.
class PatientRecordScreen extends StatefulWidget {
  const PatientRecordScreen({super.key, required this.store, required this.id});
  final StaffStore store;
  final String id;

  @override
  State<PatientRecordScreen> createState() => _PatientRecordScreenState();
}

class _PatientRecordScreenState extends State<PatientRecordScreen> {
  StaffStore get store => widget.store;
  Api get api => store.api;
  RegisterEntry? patient;
  bool gone = false;
  bool broken = false;

  /// The tab pressed, or the one with something in it.
  _Show? picked;
  int page = 0;

  /// Reception and the unit's manager may change a record (patient.update).
  bool get keeps => store.role == StaffRole.receptionist || store.role == StaffRole.manager;

  void _drawn() => setState(() {});

  @override
  void initState() {
    super.initState();
    store.addListener(_drawn);
    unawaited(read());
  }

  @override
  void dispose() {
    store.removeListener(_drawn);
    super.dispose();
  }

  Future<void> read() async {
    try {
      final found = await api.get('/patients/${Uri.encodeComponent(widget.id)}');
      if (mounted) {
        setState(() {
          patient = RegisterEntry(found);
          gone = broken = false;
        });
      }
    } on ApiError catch (e) {
      if (!mounted) return;
      setState(() {
        gone = e.status == 404;
        // What was read stays through a refresh that failed.
        broken = !gone && patient == null;
        if (gone) patient = null;
      });
    }
  }

  /// A sheet that changed something says what, and the record is read again.
  Future<void> done(Future<String?> asked) async {
    final said = await asked;
    if (said == null || !mounted) return;
    unawaited(HapticFeedback.mediumImpact());
    say(context, said);
    await read();
  }

  void back() => context.canPop() ? context.pop() : context.go('/console/patients');

  @override
  Widget build(BuildContext context) {
    final shown = patient;
    final side = context.isTablet ? 28.0 : 16.0;
    return CarePage(
      top: CareTop(tr('Patient record'), back: tr('Back to patients'), onBack: back),
      child: shown == null
          ? SingleChildScrollView(
              padding: EdgeInsets.all(side),
              child: gone
                  ? CareEmpty(
                      icon: 'user',
                      title: tr('This patient is not on the register'),
                      line: tr('The link may be old, or the account may have been deleted.'),
                      action: tr('Open the register'),
                      onAction: () => context.go('/console/patients'),
                    )
                  : broken
                  ? CareEmpty(
                      icon: 'user',
                      title: tr('The record could not be loaded'),
                      line: tr('Check your connection and try again.'),
                      action: tr('Try again'),
                      onAction: () {
                        setState(() => broken = false);
                        unawaited(read());
                      },
                    )
                  : CareLoading(tr('Loading the record'), height: 320),
            )
          : RefreshIndicator(
              color: context.look.next,
              onRefresh: read,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: EdgeInsets.fromLTRB(side, 0, side, 28 + MediaQuery.paddingOf(context).bottom),
                children: [LayoutBuilder(builder: (context, box) => _page(shown, beside: box.maxWidth >= 700))],
              ),
            ),
    );
  }

  static List<Widget> _spaced(List<Widget> cards) => [
    for (final (i, card) in cards.indexed) ...[if (i > 0) const SizedBox(height: 14), card],
  ];

  Widget _page(RegisterEntry p, {required bool beside}) {
    final visits = visitsOf([
      for (final v in (p.raw['appointments'] as List? ?? const [])) Appointment(v as Map<String, dynamic>),
    ]);
    final first = visits.coming.isEmpty && visits.history.isNotEmpty ? _Show.history : _Show.coming;
    final show = picked == null || (beside && picked == _Show.details) ? first : picked!;
    final standing = p.raw['privacyNotice'] as Map<String, dynamic>?;
    final open = standing?['answer'] != 'AGREED';
    final notice = NoticePart(
      standing: standing,
      keeps: keeps,
      onRead: () => unawaited(
        done(readNotice(context, api, id: p.id, name: p.given ?? p.name, child: p.raw['underAge'] == true)),
      ),
    );
    final details = [
      if (!open) notice,
      ...familyCards(context, api, p, keeps: keeps, done: (asked) => unawaited(done(asked))),
      _facts(p),
      if (keeps && !p.hasAccount)
        CarePill(
          tr('Join an account to this record'),
          kind: PillKind.soft,
          icon: 'users',
          onTap: () => unawaited(done(joinAccount(context, api, p))),
        ),
      CareSaid(
        'shield',
        tr('What a patient writes ahead of a visit is never shown here. Opening this record is in the audit log.'),
        small: true,
      ),
    ];
    final tabs = [_Show.coming, _Show.history, if (!beside) _Show.details];
    final front = _spaced([
      Rise(child: _who(p)),
      // Still to be read, or refused: said before anything else about them.
      if (open) notice,
      if (beside) ...details,
    ]);
    final list = [
      CareTabs(
        labels: [
          for (final t in tabs)
            switch (t) {
              _Show.coming => tr('Coming {0}', [visits.coming.length]),
              _Show.history => tr('History {0}', [visits.history.length]),
              _Show.details => tr('Details'),
            },
        ],
        at: tabs.indexOf(show),
        onPick: (i) => setState(() {
          picked = tabs[i];
          page = 0;
        }),
      ),
      const SizedBox(height: 14),
      if (show == _Show.details)
        ..._spaced(details)
      else
        ..._visits(p, show == _Show.coming ? visits.coming : visits.history, show),
    ];
    Widget column(List<Widget> children) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children);
    return beside
        ? Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: column(front)),
              const SizedBox(width: 18),
              Expanded(child: column(list)),
            ],
          )
        : column([...front, const SizedBox(height: 14), ...list]);
  }

  Widget _who(RegisterEntry p) => CareStatement(
    compact: true,
    eyebrow: p.number ?? tr('No patient number'),
    title: p.name,
    facts: [
      Text([age(p.born), phoneShown(p.phone)].nonNulls.join(' · '), style: Words.body(quietOnStatement)),
    ],
    actions: [
      if (store.books)
        Expanded(
          child: CarePill(
            tr('Book a visit'),
            kind: PillKind.onStatement,
            icon: 'calendar',
            onTap: () => unawaited(context.push('/console/book?patient=${p.id}')),
          ),
        ),
      if (store.books && p.phone != null) const SizedBox(width: 10),
      if (p.phone != null)
        CareIconButton(
          'phone',
          label: tr('Call {0}', [p.name]),
          size: 48,
          color: onStatement,
          fill: onStatement.withValues(alpha: .16),
          onTap: () => unawaited(launchUrl(Uri(scheme: 'tel', path: p.phone))),
        ),
    ],
  );

  Widget _facts(RegisterEntry p) {
    String proven(String field) => p.raw[field] == true ? tr('verified') : tr('not verified');
    final born = DateTime.tryParse(p.born ?? '');
    return CareFacts(
      title: tr('On the register'),
      facts: [
        (tr('Mobile'), p.phone == null ? tr('No phone') : '${phoneShown(p.phone)}, ${proven('phoneVerified')}'),
        (tr('Email'), p.raw['email'] == null ? tr('None') : '${p.raw['email']}, ${proven('emailVerified')}'),
        (tr('Date of birth'), born == null ? tr('Not given') : dated(ClinicClock.onDate(p.born!))),
        (tr('Account'), p.hasAccount ? tr('Signs in to Atria') : tr('No account yet')),
        (tr('Registered'), p.raw['source'] == 'DESK' ? tr('At the desk') : tr('Online')),
      ],
    );
  }

  List<Widget> _visits(RegisterEntry p, List<Appointment> visits, _Show show) {
    final own = p.raw['visitScope'] == 'own';
    if ((p.raw['appointments'] as List? ?? const []).isEmpty) {
      return [
        CareEmpty(
          icon: 'calendar',
          title: tr('Their visits will be listed here'),
          line: own
              ? tr('A visit booked with you appears here with its day, time and state.')
              : tr('A visit booked in your unit appears here with its day, time and doctor.'),
        ),
      ];
    }
    if (visits.isEmpty) {
      return [
        show == _Show.coming
            ? CareEmpty(
                icon: 'calendar',
                title: tr('No visit is coming'),
                line: tr('Earlier visits are under History.'),
                action: tr('Look at the history'),
                onAction: () => setState(() => picked = _Show.history),
              )
            : CareEmpty(
                icon: 'clock',
                title: tr('No earlier visit'),
                line: tr('A visit moves here once it is over or cancelled.'),
              ),
      ];
    }
    final pages = Pages(visits, _rows, page);
    return [
      Padding(
        padding: const EdgeInsets.only(left: 4, bottom: 10),
        child: Text(
          own ? tr('Your visits with them') : tr('Visits in your unit'),
          style: Words.body(context.look.detail),
        ),
      ),
      for (final (i, visit) in pages.shown.indexed) ...[
        if (i > 0) const SizedBox(height: 10),
        Rise(
          index: i < 6 ? 1 + i ~/ 2 : 4,
          child: _RecordVisit(visit: visit, store: store),
        ),
      ],
      if (pages.pages > 1)
        Pager.of(
          pages,
          onPrevious: () => setState(() => page = pages.page - 1),
          onNext: () => setState(() => page = pages.page + 1),
        ),
    ];
  }
}

/// One of their visits: the day, with whom, and how it stands.
class _RecordVisit extends StatelessWidget {
  const _RecordVisit({required this.visit, required this.store});
  final Appointment visit;
  final StaffStore store;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final dir = store.directory;
    final unit = dir?.clinic(visit.clinicId)?.name;
    final doctor = dir?.clinician(visit.clinicianId)?.name;
    final (said, tone) = visitStanding(visit);
    // Within half a year, the month says which year it is.
    final near = visit.startAt.difference(DateTime.now()).inDays.abs() < 183;
    return CareCard(
      padding: const EdgeInsets.fromLTRB(10, 10, 16, 10),
      onTap: () => unawaited(context.push('/console/visits/${visit.id}')),
      child: Row(
        children: [
          CareDate(month: ClinicClock.month(visit.startAt), date: ClinicClock.date(visit.startAt)),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(doctor ?? unit ?? tr('Visit'), style: Words.name(look.title)),
                const SizedBox(height: 2),
                Text(
                  [
                    ClinicClock.time(visit.startAt),
                    if (!near) ClinicClock.isoDate(visit.startAt).substring(0, 4),
                    dir?.type(visit.typeId)?.name,
                  ].nonNulls.join(' · '),
                  style: Words.detail(look.detail),
                ),
                const SizedBox(height: 2),
                Text(said, style: Words.detail(toneInk(look, tone), weight: 700)),
              ],
            ),
          ),
          const SizedBox(width: 10),
          AtriaIcon('chevronRight', size: 18, color: look.detail),
        ],
      ),
    );
  }
}
