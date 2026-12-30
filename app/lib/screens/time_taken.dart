import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/booking.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';

/// Times offered: enough to choose from without scrolling a phone twice.
const _offered = 6;
const _week = 7;
const _weeks = 2;

typedef _Opening = ({Clinician clinician, DateTime at});

/// Somebody else booked the time first (FR-BKG-03): what happened, and the
/// closest free times instead (web/src/patient/TimeTaken.tsx).
///
/// The same doctor's times and those of colleagues in the same specialty,
/// nearest to the one that went. It looks a week ahead, then one more, by
/// itself. Answers already given go with the new time. Gives the visit made,
/// or nothing when it was closed.
Future<Appointment?> showTimeTaken(
  BuildContext context, {
  required Api api,
  required PatientData data,
  required Clinician clinician,
  required AppointmentType type,
  required DateTime taken,
  Map<String, Object?>? answers,
}) => showCareSheet<Appointment>(
  context,
  builder: (_) => _TimeTaken(api: api, data: data, clinician: clinician, type: type, taken: taken, answers: answers),
);

class _TimeTaken extends StatefulWidget {
  const _TimeTaken({
    required this.api,
    required this.data,
    required this.clinician,
    required this.type,
    required this.taken,
    required this.answers,
  });
  final Api api;
  final PatientData data;
  final Clinician clinician;
  final AppointmentType type;
  final DateTime taken;
  final Map<String, Object?>? answers;

  @override
  State<_TimeTaken> createState() => _TimeTakenState();
}

class _TimeTakenState extends State<_TimeTaken> {
  List<_Opening>? openings;

  /// Nothing could be read, which is not the same as nothing being free.
  bool unread = false;
  _Opening? choice;
  String key = newKey();
  bool busy = false;
  String? failure;

  @override
  void initState() {
    super.initState();
    unawaited(look());
  }

  Future<void> look() async {
    setState(() {
      openings = null;
      choice = null;
      unread = false;
    });
    final own = widget.clinician.id;
    // This doctor, then colleagues who give the same kind of visit.
    final peers = [
      widget.clinician,
      ...widget.data.bookable.where(
        (c) => c.id != own && c.specialty == widget.clinician.specialty && widget.type.offeredAt(c.clinicId),
      ),
    ];
    final until = lastDate(widget.type);
    int away(_Opening o) => o.at.difference(widget.taken).inMinutes.abs();
    var read = false;
    for (var week = 0; week < _weeks; week++) {
      final from = ClinicClock.shiftDate(ClinicClock.isoDate(widget.taken), week * _week);
      final last = ClinicClock.shiftDate(from, _week - 1);
      final to = until != null && last.compareTo(until) > 0 ? until : last;
      if (from.compareTo(to) > 0) break;
      final found = await Future.wait([
        for (final peer in peers)
          freeDays(widget.api, peer.id, widget.type.id, from, to)
              .then<List<_Opening>?>(
                (days) => [
                  for (final times in days.values)
                    for (final at in times) (clinician: peer, at: at),
                ],
              )
              .catchError((Object _) => null),
      ]);
      if (!mounted) return;
      read = read || found.any((one) => one != null);
      // Only the time that was taken is gone: a colleague may be free at the same hour.
      final near =
          [for (final one in found) ...?one].where((o) => o.clinician.id != own || o.at != widget.taken).toList()
            ..sort((a, b) {
              final by = away(a).compareTo(away(b));
              if (by != 0) return by;
              return (b.clinician.id == own ? 1 : 0) - (a.clinician.id == own ? 1 : 0);
            });
      if (near.isNotEmpty) {
        setState(() => openings = near.take(_offered).toList()..sort((a, b) => a.at.compareTo(b.at)));
        return;
      }
    }
    setState(() {
      unread = !read;
      openings = const [];
    });
  }

  Future<void> book() async {
    final chosen = choice;
    if (chosen == null) return;
    setState(() {
      busy = true;
      failure = null;
    });
    final asked = await askForTime(
      widget.api,
      typeId: widget.type.id,
      clinicianId: chosen.clinician.id,
      at: chosen.at,
      key: key,
      answers: widget.answers,
    );
    if (!mounted) return;
    setState(() => busy = false);
    switch (asked) {
      case Made(:final visit):
        Navigator.of(context).pop(visit);
      case Gone():
        setState(() => failure = tr('That one has just gone too. Choose another.'));
        unawaited(look());
      case Refused(:final why):
        setState(() => failure = why);
        unawaited(look());
      case Unsent(:final why, :final outcomeUnknown, :final passing):
        // Not a taken time: the choice stays, and the same key is sent again.
        setState(
          () => failure = passing
              ? tr('{0} Your choice is kept. Try again{1}', [
                  why,
                  outcomeUnknown ? tr(': it will not book twice.') : tr(' when you are ready.'),
                ])
              : why,
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final found = openings;
    return CareSheet(
      icon: 'clock',
      title: tr('{0} has just been taken', [ClinicClock.time(widget.taken)]),
      line: widget.answers == null
          ? tr('Somebody confirmed it before you. Nothing was booked and nothing was charged.')
          : tr(
              'Somebody confirmed it before you. Nothing was booked or charged, and your answers go with the new time.',
            ),
      held: busy,
      pills: [
        CarePill(tr('Other times'), kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
        CarePill(
          busy
              ? tr('Booking')
              : (choice == null ? tr('Book this time') : tr('Book {0}', [ClinicClock.time(choice!.at)])),
          busy: busy,
          onTap: choice == null || busy ? null : () => unawaited(book()),
        ),
      ],
      children: [
        if (found == null)
          CareLoading(tr('Looking for free times'))
        else if (unread)
          CareNotice(
            tr('The free times could not be read. Check your connection.'),
            tone: CareTone.bad,
            action: tr('Try again'),
            onAction: () => unawaited(this.look()),
          )
        else if (found.isEmpty)
          CareEmpty(
            inCard: true,
            icon: 'calendar',
            title: tr('Nothing else is free this week'),
            line: tr('Look at another week, or choose another doctor.'),
          )
        else ...[
          Padding(
            padding: const EdgeInsets.only(left: 4),
            child: Text(tr('The closest free times'), style: Words.body(look.title, weight: 700)),
          ),
          const SizedBox(height: 12),
          CareGrid(
            least: 132,
            children: [
              for (final option in found)
                CareOption(
                  on: option == choice,
                  onTap: () => setState(() {
                    choice = option;
                    key = newKey();
                    failure = null;
                  }),
                  label: tr('{0}, {1} at {2}', [
                    option.clinician.name,
                    ClinicClock.day(option.at),
                    ClinicClock.time(option.at),
                  ]),
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
                  child: (ink, quiet) => Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(ClinicClock.day(option.at), style: Words.detail(quiet)),
                      Text(
                        ClinicClock.time(option.at),
                        style: Words.name(ink, weight: 700).copyWith(fontSize: 20, height: 1.3),
                      ),
                      Text(option.clinician.name, style: Words.detail(ink, weight: 600)),
                    ],
                  ),
                ),
            ],
          ),
        ],
        if (failure != null) ...[const SizedBox(height: 14), CareNotice(failure!, tone: CareTone.bad)],
      ],
    );
  }
}
