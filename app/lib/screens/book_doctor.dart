import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../patient/booking.dart';
import '../patient/data.dart';
import '../patient/intake.dart';
import '../patient/week_times.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'time_taken.dart';

/// Booking a time with one doctor, on a page of its own (a phone), as
/// web/src/patient/BookDoctor.tsx has it.
class BookDoctorScreen extends StatelessWidget {
  const BookDoctorScreen({super.key, required this.id, required this.store});
  final String id;
  final PatientStore store;

  @override
  Widget build(BuildContext context) => CarePage(
    top: CareTop(tr('Book a visit'), back: tr('Back to doctors'), onBack: () => context.go('/find-care')),
    child: ListenableBuilder(
      listenable: store,
      builder: (context, _) => switch (store.state) {
        DataLoading() => Center(child: CareLoading(tr('Loading the doctor'))),
        DataFailed(:final message) => _Said(
          CareEmpty(
            icon: 'alert',
            title: tr('The doctor could not be read'),
            line: message,
            action: tr('Try again'),
            onAction: () => unawaited(store.reload()),
          ),
        ),
        DataReady(:final data) => switch (data.bookable.where((c) => c.id == id).firstOrNull) {
          final Clinician clinician => BookDoctor(key: ValueKey(id), clinician: clinician, data: data, store: store),
          _ => _Said(
            CareEmpty(
              icon: 'stethoscope',
              title: tr('Not taking bookings'),
              line: tr('This doctor does not take bookings here. Choose another, or see a doctor in the queue.'),
              action: tr('Back to doctors'),
              onAction: () => context.go('/find-care'),
            ),
          ),
        },
      },
    ),
  );
}

class _Said extends StatelessWidget {
  const _Said(this.child);
  final Widget child;

  @override
  Widget build(BuildContext context) => ListView(
    padding: EdgeInsets.fromLTRB(context.isTablet ? 28 : 16, 4, context.isTablet ? 28 : 16, 24),
    children: [child],
  );
}

/// The doctor, the week and its times, and the line that books one (FR-DIR-02,
/// FR-BKG-01, FR-BKG-02, FR-BKG-04, FR-BKG-05). On a tablet it stands beside
/// Find care's list.
class BookDoctor extends StatefulWidget {
  const BookDoctor({super.key, required this.clinician, required this.data, required this.store});
  final Clinician clinician;
  final PatientData data;
  final PatientStore store;

  @override
  State<BookDoctor> createState() => _BookDoctorState();
}

class _BookDoctorState extends State<BookDoctor> {
  late final types = specialistTypes(widget.data.types, widget.clinician.clinicId);
  late AppointmentType type = types.first;
  late final week = WeekTimes(
    widget.store.api,
    clinicianId: widget.clinician.id,
    typeId: type.id,
    until: lastDate(type),
  );
  String key = newKey();
  DateTime? _keyed;
  bool busy = false;
  String? failure;

  /// Answers already given and agreed to: a refused time does not lose them.
  Map<String, Object?>? kept;

  @override
  void initState() {
    super.initState();
    week.addListener(_moved);
  }

  @override
  void dispose() {
    week.dispose();
    super.dispose();
  }

  /// A new time is a new booking; what was said about the last one goes.
  void _moved() {
    setState(() {
      if (week.time == _keyed) return;
      _keyed = week.time;
      key = newKey();
      if (week.time != null) failure = null;
    });
  }

  void ofType(AppointmentType next) {
    if (next == type) return;
    setState(() {
      type = next;
      kept = null;
      failure = null;
    });
    week.ofType(next.id, lastDate(next));
  }

  /// Until when it can be given up at no cost, said before it is booked.
  String _freeUntil(DateTime at) {
    final last = at.subtract(Duration(minutes: type.cancellationWindowMinutes ?? 0));
    return last.isAfter(DateTime.now())
        ? tr('Free to cancel until {0}, {1}', [ClinicClock.day(last), ClinicClock.time(last)])
        : tr('This soon, cancelling counts as late');
  }

  Future<Asked> _ask(DateTime at, [Map<String, Object?>? answers]) => askForTime(
    widget.store.api,
    typeId: type.id,
    clinicianId: widget.clinician.id,
    at: at,
    key: key,
    answers: answers,
  );

  static String _said(Unsent u) => u.passing
      ? tr('{0} Your choices are kept. Try again{1}', [
          u.why,
          u.outcomeUnknown ? tr(': it will not book twice.') : tr(' when you are ready.'),
        ])
      : u.why;

  Future<void> book() async {
    final at = week.time;
    if (at == null || busy) return;
    final form = IntakeForm.of(type.intakeForm);
    Asked? asked;
    if (form != null && form.fields.isNotEmpty) {
      // The questions come before the time is held, and stay open with their
      // answers when the booking does not get through.
      await showIntake(
        context,
        form: form,
        clinician: widget.clinician.name,
        initial: kept,
        at: at,
        onSend: (answers) async {
          if (answers != null) kept = answers;
          final got = await _ask(at, answers);
          asked = got;
          return got is Unsent ? _said(got) : null;
        },
      );
      if (asked is Unsent) return;
    } else {
      setState(() {
        busy = true;
        failure = null;
      });
      asked = await _ask(at);
      if (mounted) setState(() => busy = false);
    }
    if (mounted && asked != null) await _answered(asked!, at);
  }

  Future<void> _answered(Asked asked, DateTime at) async {
    switch (asked) {
      case Made(:final visit):
        _booked(visit);
      case Refused(:final why, :final again):
        if (again) week.again();
        setState(() => failure = why);
      case Unsent():
        setState(() => failure = _said(asked));
      case Gone():
        final made = await showTimeTaken(
          context,
          api: widget.store.api,
          data: widget.data,
          clinician: widget.clinician,
          type: type,
          taken: at,
          answers: kept,
        );
        if (!mounted) return;
        if (made == null) return week.again();
        _booked(made);
    }
  }

  void _booked(Appointment visit) {
    widget.store.put(visit);
    unawaited(widget.store.reload(quiet: true));
    context.go('/booked/${visit.id}');
  }

  @override
  Widget build(BuildContext context) {
    final clinician = widget.clinician;
    final unit = widget.data.clinics.where((u) => u.id == clinician.clinicId).firstOrNull;
    final minutes = (type.durationUnits ?? 0) * widget.data.gridUnitMinutes;
    final side = context.isTablet ? 28.0 : 16.0;
    final time = week.time;
    const inner = 18.0;
    return Column(
      children: [
        Expanded(
          child: ListView(
            padding: EdgeInsets.fromLTRB(side, 4, side, 24),
            children: [
              Rise(
                child: CareStatement(
                  compact: true,
                  eyebrow: clinician.specialty ?? type.name,
                  title: clinician.name,
                  face: context.isTablet
                      ? CareFace(
                          words: initials(clinician.givenName, clinician.familyName),
                          size: 84,
                          fill: onStatement.withValues(alpha: .16),
                          ink: onStatement,
                        )
                      : null,
                  facts: [
                    if (unit != null) Text(unit.name, style: Words.name(onStatement)),
                    const SizedBox(height: 4),
                    Text([lengthWords(minutes), ?type.fee].join(' · '), style: Words.detail(quietOnStatement)),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              Rise(
                index: 1,
                child: CareCard(
                  padding: const EdgeInsets.all(inner),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (types.length > 1) ...[
                        CareSlide(
                          bleed: inner,
                          children: [
                            for (final option in types)
                              CareChoice(option.name, on: option == type, onTap: () => ofType(option)),
                          ],
                        ),
                        const SizedBox(height: 12),
                      ],
                      WeekTimesView(week: week, doctor: clinician.name, bleed: inner),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 14),
              Rise(
                index: 2,
                child: CareCards(
                  children: [
                    CareFacts(
                      title: tr('About {0}', [clinician.name]),
                      facts: [
                        (tr('Speaks'), clinician.languages.map(languageName).join(', ')),
                        (tr('Qualifications'), clinician.qualifications.join(', ')),
                        (
                          tr('On the medical register'),
                          clinician.registrationYear == null ? '' : tr('Since {0}', [clinician.registrationYear]),
                        ),
                        (tr('Where'), [?unit?.name, ?unit?.address].where((s) => s.isNotEmpty).join(', ')),
                      ],
                    ),
                    GoodToKnow(type: type),
                  ],
                ),
              ),
            ],
          ),
        ),
        // A week with nothing free has nothing to book, and offers the next one instead.
        if (!week.empty || failure != null)
          CareDock(
            ask: tr('Choose a time'),
            line: time == null ? null : '${ClinicClock.day(time)}, ${ClinicClock.time(time)}',
            sub: time == null ? null : _freeUntil(time),
            action: tr('Book'),
            busyAction: tr('Booking'),
            busy: busy,
            failure: failure,
            onAction: () => unawaited(book()),
          ),
      ],
    );
  }
}

/// Said before anything is booked: the fee and how it is paid, until when it
/// can be given up at no cost (FR-BKG-05), and what to bring. Whether the
/// hospital takes mobile money is known only once a visit exists, so this says
/// where it would show and never promises it (ADR 0023).
class GoodToKnow extends StatelessWidget {
  const GoodToKnow({super.key, required this.type});
  final AppointmentType? type;

  @override
  Widget build(BuildContext context) {
    final fee = type?.fee;
    final window = type?.cancellationWindowMinutes ?? 0;
    return CarePoints(
      title: tr('Good to know'),
      points: [
        (
          icon: 'clipboard',
          title: fee == null ? tr('The desk tells you the visit fee') : tr('Visit fee {0}', [fee]),
          line: tr(
            'Nothing is charged now. You can pay at the hospital. If it takes mobile money, you will see that '
            'choice on your visit.',
          ),
        ),
        if (window > 0)
          (
            icon: 'calendar',
            title: tr('Free to cancel until {0} before', [lengthWords(window)]),
            line: tr('After that, cancelling is recorded as late.'),
          ),
        (icon: 'clock', title: tr('Arrive 10 minutes early'), line: tr('Bring your ID and any referral letter.')),
      ],
    );
  }
}
