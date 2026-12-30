import 'package:add_2_calendar/add_2_calendar.dart' as device;
import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/words.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import 'data.dart';

/// "Add to calendar" (web/src/patient/AddToCalendar.tsx): a choice of the
/// calendars people use most, each with its own logo. Google Calendar and
/// Outlook open their own new-event page, filled in, for the person to save to
/// their account. Where the web hands Apple Calendar and other apps an .ics
/// file, the app opens the phone's own calendar with the event filled in.
/// Nothing leaves Atria until the person picks one, and then only what the
/// event needs: what, with whom, where, when and the reference.
({String title, String where, String details}) _event(Appointment a, PatientData data) {
  final clinic = data.clinicOf(a);
  final where = [clinic?.name, clinic?.address].whereType<String>().join(', ');
  final what = data.typeOf(a)?.name ?? tr('Visit');
  // A queue place has no doctor yet: one is assigned at check-in.
  if (a.sessionId != null) {
    return (
      title: tr('{0}, place {1}', [what, a.position ?? '']),
      where: where,
      details: tr('Atria reference {0}. Come to the desk inside this window.', [a.reference]),
    );
  }
  return (
    title: tr('{0} with {1}', [what, clinicianName(data.clinicianOf(a))]),
    where: where,
    details: tr('Atria reference {0}. Arrive a few minutes early.', [a.reference]),
  );
}

String _stamp(DateTime instant) =>
    instant.toUtc().toIso8601String().replaceAll(RegExp('[-:]'), '').replaceFirst(RegExp(r'\.\d+'), '');

/// Google Calendar's page for a new event, filled in; times in UTC so it lands
/// at the clinic's time whatever zone the calendar is set to.
Uri googleCalendarLink(Appointment a, PatientData data) {
  final e = _event(a, data);
  return Uri.https('calendar.google.com', '/calendar/render', {
    'action': 'TEMPLATE',
    'text': e.title,
    'dates': '${_stamp(a.startAt)}/${_stamp(a.endAt)}',
    'details': e.details,
    'location': e.where,
  });
}

/// Outlook's page for a new event, filled in; it reads ISO times with their offset.
Uri outlookCalendarLink(Appointment a, PatientData data) {
  final e = _event(a, data);
  return Uri.https('outlook.live.com', '/calendar/0/action/compose', {
    'path': '/calendar/action/compose',
    'rru': 'addevent',
    'subject': e.title,
    'startdt': a.startAt.toUtc().toIso8601String(),
    'enddt': a.endAt.toUtc().toIso8601String(),
    'body': e.details,
    'location': e.where,
  });
}

Widget _logo(BuildContext context, String file) => Container(
  width: 46,
  height: 46,
  padding: const EdgeInsets.all(11),
  // The logos are drawn for white.
  decoration: BoxDecoration(
    color: const Color(0xFFFFFFFF),
    shape: BoxShape.circle,
    border: Border.all(color: context.look.hair, width: 1.5),
  ),
  child: SvgPicture.asset('assets/calendar/$file'),
);

Future<void> addToCalendar(BuildContext context, Appointment a, PatientData data) async {
  final choices = <(String, String, String, Future<Object?> Function())>[
    (
      'google-calendar.svg',
      'Google Calendar',
      tr('Opens in your browser, filled in'),
      () => launchUrl(googleCalendarLink(a, data), mode: LaunchMode.externalApplication),
    ),
    (
      'outlook.svg',
      'Outlook',
      tr('Opens in your browser, filled in'),
      () => launchUrl(outlookCalendarLink(a, data), mode: LaunchMode.externalApplication),
    ),
    (
      'apple.svg',
      tr("This phone's calendar"),
      tr('Apple Calendar, or whichever calendar app you use'),
      () {
        final e = _event(a, data);
        return device.Add2Calendar.addEvent2Cal(
          device.Event(
            title: e.title,
            description: e.details,
            location: e.where,
            startDate: a.startAt.toLocal(),
            endDate: a.endAt.toLocal(),
            iosParams: const device.IOSParams(reminder: Duration(hours: 2)),
          ),
        );
      },
    ),
  ];
  final pick = await showCareSheet<Future<Object?> Function()>(
    context,
    builder: (sheet) => CareSheet(
      icon: 'calendar',
      title: tr('Add to calendar'),
      line: tr('Choose the one you use. Nothing leaves Atria until you do.'),
      pills: [CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
      children: [
        for (final (i, (logo, name, line, add)) in choices.indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          CareRow(
            leading: _logo(sheet, logo),
            title: name,
            detail: line,
            fill: sheet.look.ground,
            onTap: () => Navigator.of(sheet).pop(add),
          ),
        ],
      ],
    ),
  );
  await pick?.call();
}
