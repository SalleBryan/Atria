import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../auth/forms.dart';
import '../patient/booking.dart' show dayWord, newUuid, wire;
import '../patient/data.dart';
import '../patient/queue_today.dart';
import '../patient/week_times.dart';
import '../screens/join_queue.dart' show SessionOption;
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_form.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart';
import '../ui/layout.dart';
import '../ui/search.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart' show todayIso;
import 'new_patient.dart';
import 'refusals.dart';
import 'register.dart';

/// How they reached the desk. Never "online", which only a patient's own booking is.
enum Channel {
  phone('PHONE', 'Phone', 'They called. Note the number to call back on.'),
  walkIn('WALK_IN', 'Walk-in', 'They are at the desk. Booked for today.'),
  referral('REFERRAL', 'Referral', 'Sent by another facility. Specialist visits and procedures only.');

  const Channel(this.wire, this._words, this._hint);
  final String wire;
  final String _words;
  String get words => tr(_words);
  final String _hint;
  String get hint => tr(_hint);
}

/// What a booking still needs, in the order it is asked.
enum Part {
  patient('Search for them in the register.'),
  callback('Add the number to call back on.'),
  facility('Add the facility that referred them.'),
  doctor('Choose a doctor.'),
  type('Choose a visit type.'),
  time('Choose a day and time.'),
  place('Choose a part of the day.');

  const Part(this._need);
  final String _need;
  String get need => tr(_need);
}

enum _Step { who, how, whom, when }

/// The parts not answered yet. The number and the facility count only for the
/// channel that asks for them, and a place in the queue has no doctor to choose.
List<Part> missingOf({
  required bool patient,
  required Channel channel,
  required String callback,
  required String facility,
  required bool doctor,
  required bool type,
  required bool time,
  bool queue = false,
  bool place = false,
}) => [
  if (!patient) Part.patient,
  if (channel == Channel.phone && !isMobile(callback)) Part.callback,
  if (channel == Channel.referral && facility.trim().length < 2) Part.facility,
  if (queue) ...[
    if (!place) Part.place,
  ] else ...[
    if (!doctor) Part.doctor else if (!type) Part.type,
    if (!time) Part.time,
  ],
];

/// Doctors on one page, and how many make a search worth having.
const _doctorsPage = 20;
const _doctorsSearch = 6;

/// Days shown in the row; the calendar has the rest.
const _days = 7;

/// Booking for a patient at the desk (FR-BKG-07, FR-STF-14; web:
/// BookForPatient.tsx): who, how they reached the desk, with whom, and when. A
/// phone asks one at a time; a tablet shows all four. A walk-in is for today,
/// and a referral is for a specialist visit or a procedure.
///
/// The general line has no doctor to choose (FR-BKG-11): it is a place in the
/// unit's queue, by day and part of the day, and whoever is free sees them. A
/// unit that only runs a queue is never shown a doctor here, and a clinician
/// books only themselves.
class BookForPatientScreen extends StatefulWidget {
  const BookForPatientScreen({super.key, required this.store, this.patientId, this.clinicianId});
  final StaffStore store;
  final String? patientId;
  final String? clinicianId;

  @override
  State<BookForPatientScreen> createState() => _BookForPatientScreenState();
}

class _BookForPatientScreenState extends State<BookForPatientScreen> {
  StaffStore get store => widget.store;
  Api get api => store.api;

  /// One form, one booking: sent again after a lost answer it returns the
  /// first, and the next form starts a new one.
  final opening = newUuid();

  RegisterEntry? patient;
  late bool finding = widget.patientId != null;

  /// Why the patient named by the page before could not be read.
  String? unread;

  Channel channel = Channel.phone;
  final callback = TextEditingController();
  final facility = TextEditingController();
  final referrer = TextEditingController();
  final note = TextEditingController();
  late final form = CareForm({
    'callback': () => channel == Channel.phone && !isMobile(_number)
        ? tr('Enter a number to call back on, such as 6 70 00 00 00.')
        : null,
    'facility': () => channel == Channel.referral && facility.text.trim().length < 2
        ? tr('Enter the facility that sent them.')
        : null,
  });

  late String? clinicianId = store.ownCalendar ? store.me.staffId : widget.clinicianId;
  String? typeId;
  WeekTimes? week;
  final find = TextEditingController();
  int page = 0;

  /// A doctor, or a place in the queue, where the unit gives both.
  late bool? asksDoctor = widget.clinicianId != null ? true : null;
  final sessions = QueueSessions();
  String? _asked;
  String? pickedDay;
  String? pickedSession;

  late _Step step = widget.patientId == null ? _Step.who : _Step.how;
  final scroll = ScrollController();
  bool busy = false;
  String? failure;

  String get _number => normalisePhone(callback.text);

  void _drawn() {
    if (mounted) setState(() {});
  }

  @override
  void initState() {
    super.initState();
    store.addListener(_load);
    for (final c in [callback, facility, find]) {
      c.addListener(_drawn);
    }
    form.addListener(_drawn);
    sessions.addListener(_drawn);
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
    if (widget.patientId case final String id) unawaited(_read(id));
  }

  @override
  void dispose() {
    store.removeListener(_load);
    week?.dispose();
    form.dispose();
    sessions.dispose();
    scroll.dispose();
    for (final c in [callback, facility, referrer, note, find]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _read(String id) async {
    try {
      final found = RegisterEntry(await api.get('/patients/${Uri.encodeComponent(id)}'));
      if (!mounted) return;
      setState(() {
        patient = found;
        if (callback.text.isEmpty) callback.text = phoneTyped(found.phone);
      });
    } on ApiError catch (e) {
      if (!mounted) return;
      setState(() {
        unread = e.status == 404
            ? tr('That patient is not on the register. Search for them here.')
            : tr('The patient could not be loaded. Search for them here.');
        step = _Step.who;
      });
    }
    if (mounted) setState(() => finding = false);
  }

  /// Once the directory is here, the unit's queue is read, and the doctor's times.
  void _load() {
    if (!mounted) return;
    setState(() {});
    if (general != null && unit != null && _asked != unit!.id) {
      _asked = unit!.id;
      unawaited(sessions.read(api, [unit!]));
    }
    _times();
  }

  // ------------------------------------------------------------ what there is

  StaffDirectory? get dir => store.directory;
  Clinic? get unit => dir?.clinic(store.me.clinicId);

  List<Clinician> get clinicians => [
    for (final c in dir?.clinicians ?? const <Clinician>[])
      // The desk books in its own unit; a clinician only themselves.
      if (c.id == store.me.staffId || (!store.ownCalendar && c.clinicId == store.me.clinicId)) c,
  ];
  Clinician? get clinician => clinicians.where((c) => c.id == clinicianId).firstOrNull;

  List<AppointmentType> get types => [
    if (clinician case final Clinician who)
      for (final t in dir?.types ?? const <AppointmentType>[])
        if (withDoctor(t, who.clinicId)) t,
  ];

  /// A clinician booking is most often the next visit with them.
  AppointmentType? get type =>
      types.where((t) => t.id == typeId).firstOrNull ??
      (store.ownCalendar ? types.where((t) => t.code == 'SPEC_FOLLOW').firstOrNull : null) ??
      types.firstOrNull;

  /// The queue's own kind of visit, where the unit runs one.
  AppointmentType? get general => store.ownCalendar
      ? null
      : dir?.types.where((t) => t.serviceLine == 'GENERAL' && t.offeredAt(store.me.clinicId)).firstOrNull;
  bool get appoints => clinicians.isNotEmpty && (dir?.types.any((t) => withDoctor(t, store.me.clinicId)) ?? false);

  /// A referral is never for the general line, so it always asks for a doctor.
  bool get both => general != null && appoints && channel != Channel.referral;
  bool get queued => general != null && (!appoints || (both && asksDoctor != true));

  List<QueueSession>? get open {
    final now = '${todayIso()}T${ClinicClock.time(DateTime.now())}';
    return sessions.found
        ?.where((s) => s.raw['status'] != 'CLOSED' && '${s.date}T${s.end}'.compareTo(now) > 0)
        .where((s) => channel != Channel.walkIn || s.date == todayIso())
        .toList();
  }

  String? get day => pickedDay ?? nextPlaces(open ?? const [])?.date;
  List<QueueSession> get onDay => [...?open?.where((s) => s.date == day)]..sort((a, b) => a.start.compareTo(b.start));

  /// One that filled up while it was being chosen is no longer a choice, and
  /// never swapped for another. A walk-in starts on the one open now.
  QueueSession? get place {
    final first = channel == Channel.walkIn && pickedSession == null ? nextPlaces(onDay)?.id : null;
    final all = onDay;
    return all.where((s) => s.remaining > 0 && (s.id == (pickedSession ?? first) || all.length == 1)).firstOrNull;
  }

  List<Part> get missing => missingOf(
    patient: patient != null,
    channel: channel,
    callback: _number,
    facility: facility.text,
    doctor: clinician != null,
    type: type != null,
    time: week?.time != null,
    queue: queued,
    place: place != null,
  );

  /// The week of the doctor and the visit chosen, read afresh when either changes.
  void _times() {
    final who = clinician;
    final what = type;
    final today = channel == Channel.walkIn;
    if (who == null || what == null || queued) return;
    if (week case final WeekTimes now) {
      if (now.clinicianId == who.id && now.typeId == what.id && now.onlyToday == today) return;
      now
        ..removeListener(_drawn)
        ..dispose();
    }
    setState(() {
      week = WeekTimes(api, clinicianId: who.id, typeId: what.id, onlyToday: today)..addListener(_drawn);
    });
  }

  // ------------------------------------------------------------- what is done

  List<_Step> get steps => [
    for (final s in _Step.values)
      if (s != _Step.whom || appoints || general == null) s,
  ];

  void _go(_Step to) {
    FocusScope.of(context).unfocus();
    setState(() => step = to);
    if (scroll.hasClients) scroll.jumpTo(0);
  }

  void _choose(RegisterEntry who) {
    setState(() {
      patient = who;
      unread = null;
      failure = null;
      callback.text = phoneTyped(who.phone);
    });
    if (!context.isTablet) _go(_Step.how);
  }

  Future<void> _new(String words) async {
    final made = await newPatient(context, api, start: words, books: false);
    if (made == null || !mounted) return;
    if (made.added) say(context, tr('{0} is on the register as {1}.', [made.patient.name, made.patient.number]));
    _choose(made.patient);
  }

  void _reach(Channel how) {
    setState(() {
      channel = how;
      pickedDay = pickedSession = failure = null;
    });
    _times();
  }

  void _whom(String? id) {
    setState(() {
      clinicianId = id;
      typeId = null;
    });
    _times();
  }

  void _next() {
    if (step == _Step.how && !form.ready()) return;
    if (step == _Step.whom && !queued && (clinician == null || type == null)) return;
    _go(steps[steps.indexOf(step) + 1]);
  }

  bool get _first => step == steps.first || (step == _Step.how && widget.patientId != null && patient != null);

  void _back() {
    if (!context.isTablet && !_first) return _go(steps[steps.indexOf(step) - 1]);
    context.canPop() ? context.pop() : context.go('/console/patients');
  }

  Future<void> _book() async {
    final who = patient;
    if (busy || who == null) return;
    if (!form.ready()) {
      if (!context.isTablet) _go(_Step.how);
      return;
    }
    setState(() {
      busy = true;
      failure = null;
    });
    final reached = {
      'patientProfileId': who.id,
      'channel': channel.wire,
      if (channel == Channel.phone) 'callbackPhone': _number,
    };
    final seat = queued ? place : null;
    final at = week?.time;
    try {
      final Appointment made;
      final String said;
      if (seat != null) {
        made = Appointment(await api.send('POST', '/sessions/${Uri.encodeComponent(seat.id)}/tickets', reached));
        said = tr('{0} has place {1}.', [who.name, made.position]);
      } else {
        made = Appointment(
          await api.send(
            'POST',
            '/appointments',
            {
              ...reached,
              'clinicianProfileId': clinician!.id,
              'appointmentTypeId': type!.id,
              'startAt': wire(at!),
              if (channel == Channel.referral) ...{
                'referringFacility': facility.text.trim(),
                'referringClinicianName': referrer.text.trim(),
                'referralNote': note.text.trim(),
              },
            },
            {'Idempotency-Key': 'desk-$opening-${who.id}-${wire(at)}-${clinician!.id}'},
          ),
        );
        said = tr('Booked {0} for {1}.', [made.reference, who.name]);
      }
      if (!mounted) return;
      unawaited(HapticFeedback.mediumImpact());
      store.changed();
      say(context, said);
      context.pushReplacement('/console/visits/${made.id}');
    } on ApiError catch (e) {
      if (!mounted) return;
      unawaited(HapticFeedback.heavyImpact());
      setState(() {
        busy = false;
        failure = switch ((e.outcomeUnknown, seat != null)) {
          // Its key makes the server answer with the first booking.
          (true, false) => tr(
            'The connection dropped, so the visit may or may not be booked. Press Book visit again: '
            'it cannot be booked twice.',
          ),
          (true, true) => tr(
            'The connection dropped, so the place may or may not be given. Press Give a place again: '
            'nobody can hold two places in one session.',
          ),
          (false, true) => tr('{0} No place was given.', [staffFailure(e)]),
          (false, false) => tr('{0} Nothing was booked.', [staffFailure(e)]),
        };
      });
      if (e.outcomeUnknown) return;
      // What is free may be why it was refused, so it is read again.
      if (seat != null) {
        unawaited(sessions.read(api, [unit!]));
      } else {
        week?.again();
      }
    }
  }

  // ---------------------------------------------------------------- the page

  @override
  Widget build(BuildContext context) {
    final tablet = context.isTablet;
    return PopScope(
      canPop: tablet || _first,
      onPopInvokedWithResult: (left, _) {
        if (!left) _back();
      },
      child: CarePage(
        top: CareTop(
          tr('Book for a patient'),
          back: tablet || _first ? tr('Back') : tr('Back to the step before'),
          onBack: _back,
        ),
        child: _body(context, tablet),
      ),
    );
  }

  Widget _body(BuildContext context, bool tablet) {
    final side = tablet ? 28.0 : 16.0;
    Widget alone(Widget what) => SingleChildScrollView(padding: EdgeInsets.all(side), child: what);
    if (dir == null) {
      return alone(
        store.failure == null
            ? CareLoading(tr('Loading the doctors'), height: 320)
            : CareEmpty(
                icon: 'stethoscope',
                title: tr('The doctors could not be loaded'),
                line: tr('Check your connection and try again.'),
                action: tr('Try again'),
                onAction: () => unawaited(store.load()),
              ),
      );
    }
    if (!store.books) {
      return alone(
        CareEmpty(
          icon: 'listOrdered',
          title: tr('Your patients come through the queue'),
          line: tr(
            "Add them to today's queue. To send someone to a specialist, give them a referral and a receptionist "
            'books the visit.',
          ),
          action: tr('Open the queue'),
          onAction: () => context.go('/console/queue'),
        ),
      );
    }
    if (general == null && clinicians.isEmpty) {
      return alone(
        CareEmpty(
          icon: 'stethoscope',
          title: tr('No doctors to book with yet'),
          line: tr('Doctors of your unit appear here once an administrator adds them.'),
          action: tr('Back to the schedule'),
          onAction: () => context.go('/console'),
        ),
      );
    }
    Widget card(String title, List<Widget> children) => CareCard(
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(header: true, child: Text(title, style: Words.name(context.look.title))),
          const SizedBox(height: 14),
          ...children,
        ],
      ),
    );
    if (tablet) {
      final asks = [
        card(tr('Patient'), _who(most: 4)),
        card(tr('How they reached you'), _how(hints: false)),
        if (steps.contains(_Step.whom)) card(tr('Doctor and visit'), _with()),
      ];
      final when = card(queued ? tr('Place in the queue') : tr('Day and time'), _when());
      return Column(
        children: [
          Expanded(
            child: SingleChildScrollView(
              padding: EdgeInsets.fromLTRB(side, 4, side, 24),
              child: LayoutBuilder(
                builder: (context, box) {
                  Widget column(List<Widget> cards) => Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      for (final (i, one) in cards.indexed) ...[
                        if (i > 0) const SizedBox(height: 14),
                        Rise(index: i, child: one),
                      ],
                    ],
                  );
                  return box.maxWidth < 680
                      ? column([...asks, when])
                      : Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(child: column(asks)),
                            const SizedBox(width: 16),
                            Expanded(child: column([when])),
                          ],
                        );
                },
              ),
            ),
          ),
          _dock(),
        ],
      );
    }
    final last = step == steps.last;
    final children = switch (step) {
      _Step.who => _who(most: 8),
      _Step.how => _how(hints: true),
      _Step.whom => _with(),
      _Step.when => _when(),
    };
    return Column(
      children: [
        Padding(
          padding: EdgeInsets.symmetric(horizontal: side + 4),
          child: CareSteps(
            at: steps.indexOf(step),
            of: steps.length,
            name: switch (step) {
              _Step.who => tr('Patient'),
              _Step.how => tr('How they reached you'),
              _Step.whom => tr('Doctor and visit'),
              _Step.when => queued ? tr('Place in the queue') : tr('Day and time'),
            },
          ),
        ),
        Expanded(
          child: SingleChildScrollView(
            controller: scroll,
            padding: EdgeInsets.fromLTRB(side, 6, side, 24),
            child: Rise(
              key: ValueKey(step),
              child: CareCard(
                padding: const EdgeInsets.all(18),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
              ),
            ),
          ),
        ),
        if (last)
          _dock()
        else if (step != _Step.who || patient != null)
          Padding(
            padding: EdgeInsets.fromLTRB(side, 8, side, 14 + MediaQuery.paddingOf(context).bottom),
            child: CarePill(
              tr('Next'),
              onTap: step == _Step.whom && !queued && (clinician == null || type == null) ? null : _next,
            ),
          ),
      ],
    );
  }

  Widget _dock() {
    final need = missing;
    final at = week?.time;
    final seat = place;
    final fee = (queued ? general : type)?.fee;
    final when = queued
        ? (seat == null ? '' : '${_upper(dayWord(seat.day))}, ${seat.partWord}')
        : (at == null ? '' : '${ClinicClock.day(at)}, ${ClinicClock.time(at)}');
    return CareDock(
      ask: need.isEmpty ? '' : need.first.need,
      line: need.isEmpty ? when : null,
      sub: need.isEmpty
          ? [
              patient!.name,
              if (!queued) clinician!.name,
              if (fee != null) tr('Fee {0}', [fee]),
            ].join(' · ')
          : null,
      action: queued ? tr('Give a place') : tr('Book visit'),
      busyAction: queued ? tr('Giving the place') : tr('Booking'),
      busy: busy,
      failure: failure,
      onAction: () => unawaited(_book()),
    );
  }

  static String _upper(String text) => text[0].toUpperCase() + text.substring(1);

  // ----------------------------------------------------------- the questions

  List<Widget> _who({required int most}) => [
    if (finding)
      CareLoading(tr('Finding the patient'), height: 120)
    else if (patient case final RegisterEntry who)
      PersonChosen.patient(
        who,
        onChange: busy
            ? null
            : () => setState(() {
                patient = null;
                step = _Step.who;
              }),
      )
    else ...[
      if (unread != null) ...[CareNotice(unread!), const SizedBox(height: 14)],
      RegisterFinder(
        api: api,
        most: most,
        onPick: _choose,
        onNew: (words) => unawaited(_new(words)),
        start: CareEmpty(
          inCard: true,
          icon: 'search',
          title: tr('Find the patient first'),
          line: tr('Search the register by name, mobile or patient number.'),
          action: tr('New patient'),
          onAction: () => unawaited(_new('')),
        ),
      ),
    ],
  ];

  List<Widget> _how({required bool hints}) {
    String hint(Channel c) =>
        c == Channel.walkIn && queued ? tr("They are at the desk. They join today's queue.") : c.hint;
    final channels = [
      for (final c in Channel.values)
        if (c != Channel.referral || appoints || general == null) c,
    ];
    return [
      if (hints)
        for (final (i, c) in channels.indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          _Choice(c.words, about: hint(c), on: c == channel, onTap: () => _reach(c)),
        ]
      else ...[
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [for (final c in channels) CareChoice(c.words, on: c == channel, onTap: () => _reach(c))],
        ),
        const SizedBox(height: 10),
        Text(hint(channel), style: Words.detail(context.look.detail)),
      ],
      if (channel == Channel.phone) ...[
        const SizedBox(height: 16),
        CareShake(
          times: form.refusals,
          child: CarePhoneField(
            key: form.place('callback'),
            label: tr('Number to call back on'),
            controller: callback,
            focus: form.node('callback'),
            wrong: form.said('callback'),
          ),
        ),
      ],
      if (channel == Channel.referral) ...[
        const SizedBox(height: 16),
        CareShake(
          times: form.refusals,
          child: CareField(
            key: form.place('facility'),
            label: tr('Referring facility'),
            icon: 'building',
            controller: facility,
            focus: form.node('facility'),
            max: 120,
            capitals: TextCapitalization.words,
            action: TextInputAction.next,
            wrong: form.said('facility'),
          ),
        ),
        const SizedBox(height: 14),
        CareField(
          label: tr('Referring clinician, if named'),
          icon: 'user',
          controller: referrer,
          max: 120,
          capitals: TextCapitalization.words,
          action: TextInputAction.next,
        ),
        const SizedBox(height: 14),
        CareField(
          label: tr('What they are referred for'),
          controller: note,
          lines: 2,
          max: 500,
          capitals: TextCapitalization.sentences,
        ),
      ],
    ];
  }

  List<Widget> _with() {
    final look = context.look;
    final who = clinician;
    final words = find.text.trim().toLowerCase().split(RegExp(r'\s+')).where((w) => w.isNotEmpty);
    final matching = clinicians
        .where((c) => words.every((w) => '${c.name} ${c.specialty ?? ''}'.toLowerCase().contains(w)))
        .toList();
    final pages = Pages(matching, _doctorsPage, page);
    return [
      if (both) ...[
        for (final (doctor, title, about) in [
          (false, tr('General consultation'), tr('A place in the queue. The first free doctor sees them.')),
          (true, tr('Visit with a doctor'), tr('A day and a time with a doctor you choose.')),
        ]) ...[
          _Choice(
            title,
            about: about,
            on: queued != doctor,
            onTap: () {
              setState(() {
                asksDoctor = doctor;
                failure = null;
              });
              _times();
            },
          ),
          const SizedBox(height: 10),
        ],
        if (!queued) const SizedBox(height: 8),
      ],
      if (!queued) ...[
        if (who != null)
          PersonChosen(
            initials: [who.givenName, who.familyName].nonNulls.where((w) => w.isNotEmpty).map((w) => w[0]).join(),
            name: store.ownCalendar ? tr('{0} (you)', [who.name]) : who.name,
            about: who.specialty ?? '',
            change: tr('Choose another doctor'),
            onChange: store.ownCalendar || clinicians.length < 2 ? null : () => _whom(null),
          )
        else ...[
          if (unit != null) ...[
            Text(tr('Your unit: {0}', [unit!.name]), style: Words.body(look.detail)),
            const SizedBox(height: 10),
          ],
          if (clinicians.length > _doctorsSearch) ...[
            SearchSuggest(
              controller: find,
              placeholder: tr('Name or specialty'),
              groups: const [],
              onChanged: (_) => setState(() => page = 0),
            ),
            const SizedBox(height: 10),
          ],
          if (matching.isEmpty)
            CareEmpty(
              inCard: true,
              icon: 'search',
              title: tr('No doctor matches "{0}"', [find.text.trim()]),
              line: tr('Check the spelling, or search by specialty.'),
              action: tr("Show your unit's doctors"),
              onAction: find.clear,
            ),
          for (final (i, c) in pages.shown.indexed) ...[
            if (i > 0) const SizedBox(height: 10),
            CareRow(
              leading: CareFace(
                words: [c.givenName, c.familyName].nonNulls.where((w) => w.isNotEmpty).map((w) => w[0]).join(),
                size: 46,
              ),
              title: c.name,
              detail: c.specialty,
              fill: look.ground,
              onTap: () => _whom(c.id),
            ),
          ],
          if (pages.pages > 1)
            Pager.of(
              pages,
              noun: 'doctors',
              onPrevious: () => setState(() => page = pages.page - 1),
              onNext: () => setState(() => page = pages.page + 1),
            ),
        ],
        if (who != null) ...[
          const SizedBox(height: 18),
          if (types.isEmpty)
            CareEmpty(
              inCard: true,
              icon: 'calendar',
              title: tr('Nothing to book this way'),
              line: channel == Channel.referral
                  ? tr('A referral is for a specialist visit or a procedure, and this unit offers neither.')
                  : tr('An administrator chooses the visits a unit offers in Settings.'),
            )
          else ...[
            CareAsk(tr('Visit type')),
            const SizedBox(height: 8),
            for (final (i, t) in types.indexed) ...[
              if (i > 0) const SizedBox(height: 10),
              _Choice(
                t.name,
                about: t.fee == null ? null : tr('Fee {0}', [t.fee]),
                on: t == type,
                onTap: () {
                  setState(() => typeId = t.id);
                  _times();
                },
              ),
            ],
          ],
        ],
      ],
    ];
  }

  List<Widget> _when() {
    if (queued) return _queue();
    final who = clinician;
    if (who == null || type == null || week == null) {
      return [
        CareEmpty(
          inCard: true,
          icon: 'clock',
          title: tr('Free times show here'),
          line: tr('Choose a doctor and a visit type to see them.'),
        ),
      ];
    }
    return [
      WeekTimesView(
        week: week!,
        doctor: who.name,
        bleed: 18,
        onOther: store.ownCalendar || clinicians.length < 2
            ? null
            : () {
                _whom(null);
                if (!context.isTablet) _go(_Step.whom);
              },
      ),
    ];
  }

  /// The day and the part of it, for a place in the general queue.
  List<Widget> _queue() {
    final look = context.look;
    final all = open;
    final today = channel == Channel.walkIn;
    if (all == null) {
      return [
        sessions.failed
            ? CareEmpty(
                inCard: true,
                icon: 'listOrdered',
                title: tr('The sessions could not be loaded'),
                line: tr('Check your connection and try again.'),
                action: tr('Try again'),
                onAction: () => unawaited(sessions.read(api, [unit!])),
              )
            : CareLoading(tr('Finding the sessions'), height: 160),
      ];
    }
    if (nextPlaces(all) == null) {
      return [
        CareEmpty(
          inCard: true,
          icon: 'listOrdered',
          title: all.isNotEmpty
              ? tr('Every session is full')
              : today
              ? tr('No session is open today')
              : tr('No sessions are open yet'),
          line: today
              ? tr('Choose Phone to give them a place on another day.')
              : store.role == StaffRole.manager
              ? tr('Open a session in the queue, then give them a place here.')
              : tr('Your unit manager opens the sessions. They show here as soon as one is open.'),
          action: tr('Open the queue'),
          onAction: () => context.go('/console/queue'),
        ),
      ];
    }
    final dates = {for (final s in all) s.date}.toList()..sort();
    final chosen = day!;
    final row = dates.take(_days).contains(chosen)
        ? dates.take(_days).toList()
        : [chosen, ...dates.where((d) => d != chosen)].take(_days).toList();
    void turn(String date) => setState(() {
      pickedDay = date;
      pickedSession = failure = null;
    });
    return [
      if (!today) ...[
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
                  value: chosen,
                  first: dates.first,
                  last: dates.last,
                  open: dates.contains,
                );
                if (date != null && mounted) turn(date);
              },
            ),
          ],
        ),
        const SizedBox(height: 8),
        CareDays(
          bleed: 18,
          chosen: chosen,
          onPick: turn,
          days: [
            for (final date in row)
              () {
                final places = all.where((s) => s.date == date).fold(0, (n, s) => n + s.remaining);
                return (
                  date: date,
                  open: places > 0,
                  checking: false,
                  says: places == 0 ? tr('Full') : '$places ${places == 1 ? tr('place') : tr('places')}',
                );
              }(),
          ],
        ),
        const SizedBox(height: 16),
      ],
      CareAsk(tr('Part of the day')),
      const SizedBox(height: 8),
      for (final (i, s) in onDay.indexed) ...[
        if (i > 0) const SizedBox(height: 10),
        SessionOption(
          session: s,
          on: s.id == place?.id,
          onTap: () => setState(() {
            pickedDay = s.date;
            pickedSession = s.id;
            failure = null;
          }),
        ),
      ],
      const SizedBox(height: 14),
      Text(
        tr('They are seen by the first doctor who is free, so there is no doctor to choose.'),
        style: Words.detail(look.detail),
      ),
    ];
  }
}

/// One of a few answers, with what it means under it.
class _Choice extends StatelessWidget {
  const _Choice(this.title, {required this.on, required this.onTap, this.about});
  final String title;
  final String? about;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => CareOption(
    on: on,
    onTap: onTap,
    label: [title, about].nonNulls.join('. '),
    padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
    child: (ink, quiet) => Column(
      mainAxisAlignment: MainAxisAlignment.center,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(title, style: Words.name(ink)),
        if (about != null) Text(about!, style: Words.detail(quiet)),
      ],
    ),
  );
}
