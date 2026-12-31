import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../patient/data.dart' show initials;
import '../theme/look.dart';
import '../ui/bottom_bar.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart';
import '../ui/layout.dart';
import '../ui/side_rail.dart';
import 'data.dart';

/// One place in the staff console, and the other pages that belong to it.
class StaffPlace {
  const StaffPlace(this.path, this.label, this.icon, {this.about = '', this.also = const [], String? short})
    : short = short ?? label;
  final String path;
  final String label;

  /// Its name under an icon, where the whole of it has no room.
  final String short;
  final String icon;

  /// What it is for, where it is one of several in a list.
  final String about;
  final List<String> also;

  bool holds(String at) =>
      at == path || [if (path != '/console') path, ...also].any((p) => at == p || at.startsWith('$p/'));
}

/// The console's places for a role, as the web's StaffShell decides them. The
/// queue is a general practitioner's work, so it comes first for them.
List<StaffPlace> staffPlaces(StaffStore store) {
  final role = store.role;
  final unit = role == StaffRole.receptionist || role == StaffRole.manager;
  final queue = StaffPlace(
    '/console/queue',
    tr('Queue'),
    'listOrdered',
    about: tr("Today's outpatient queue"),
    short: tr('Queue', const [], 'menu'),
  );
  return [
    if (store.queueFirst) queue,
    StaffPlace(
      '/console',
      tr('Schedule'),
      'calendar',
      about: tr('A day, a week, a month or a year'),
      also: ['/console/week', '/console/month', '/console/year', '/console/visits'],
    ),
    StaffPlace(
      '/console/patients',
      tr('Patients'),
      'users',
      about: tr('The register, and booking for a patient'),
      short: tr('Patients', const [], 'menu'),
    ),
    if (store.runsQueue && !store.queueFirst) queue,
    if (unit)
      StaffPlace('/console/roster', tr('Roster'), 'stethoscope', about: tr('Who works in the unit, and how full')),
    if (role != StaffRole.admin)
      StaffPlace(
        '/console/availability',
        tr('Availability'),
        'clock',
        about: tr('Weekly hours and time off'),
        short: tr('Availability', const [], 'menu'),
      ),
    if (role != StaffRole.clinician)
      StaffPlace('/console/messages', tr('Messages'), 'mail', about: tr('Reminders and notices, failures first')),
    if (unit) StaffPlace('/console/payments', tr('Payments'), 'wallet', about: tr('Fees taken, and ones to look into')),
    if (store.me.qualityProgramme && role != StaffRole.receptionist)
      StaffPlace('/console/feedback', tr('Feedback'), 'star', about: tr('What patients say of their visits')),
    if (role == StaffRole.manager || role == StaffRole.admin) ...[
      StaffPlace('/console/reports', tr('Reports'), 'chart', about: tr('Who came, over any period')),
      StaffPlace('/console/audit', tr('Audit log'), 'shield', about: tr('Who opened and changed what')),
    ],
  ];
}

/// The staff console's frame, the patient app's own: on a phone the floating
/// menu with the account in its circle, on a tablet the rail, here with names.
///
/// A phone's menu holds four places, or three and More. They stay where they
/// are, and More is marked for what it holds: a place moving into the menu as
/// it opened took another from under the thumb (audit 2026-10-05).
class StaffShell extends StatelessWidget {
  const StaffShell({super.key, required this.child, required this.store, required this.location});
  final Widget child;
  final StaffStore store;
  final String location;

  static const _bar = 4;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: store,
    builder: (context, _) {
      final places = staffPlaces(store);
      final at = places.indexWhere((p) => p.holds(location));
      final account = (
        face: initials(store.me.givenName, store.me.familyName),
        on: location.startsWith('/console/account'),
        onTap: () => context.go('/console/account'),
      );
      BarPlace place(StaffPlace p, {bool short = false}) =>
          BarPlace(label: short ? p.short : p.label, icon: p.icon, onTap: () => context.go(p.path));
      // Named by its own path: its position moves as the unit's places join the
      // menu, and the page on screen would be thrown away and read again.
      final id = account.on
          ? 'account'
          : at < 0
          ? location.split('/').take(3).join('/')
          : places[at].path;
      final page = FadeThrough(id: id, child: child);
      if (context.isTablet) {
        return MenuFrame(
          menu: SideRail(places: [for (final p in places) place(p)], at: at, account: account, named: true),
          child: page,
        );
      }
      final fits = places.length <= _bar;
      final shown = fits ? places : places.sublist(0, _bar - 1);
      final rest = places.sublist(shown.length);
      return MenuFrame(
        menu: BottomBar(
          places: [
            for (final p in shown) place(p, short: true),
            if (!fits) BarPlace(label: tr('More'), icon: 'more', onTap: () => _more(context, rest)),
          ],
          at: at < shown.length ? at : _bar - 1,
          account: account,
        ),
        child: page,
      );
    },
  );

  Future<void> _more(BuildContext context, List<StaffPlace> rest) async {
    final to = await showCareSheet<String>(
      context,
      builder: (sheet) => CareSheet(
        icon: 'more',
        title: tr('More'),
        line: tr('The rest of the console.'),
        pills: [CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
        children: [
          for (final (i, p) in rest.indexed) ...[
            if (i > 0) const SizedBox(height: 10),
            CareRow(
              icon: p.icon,
              title: p.label,
              detail: p.about,
              fill: sheet.look.ground,
              on: p.holds(location) ? sheet.look.nextInk : null,
              onTap: () => Navigator.of(sheet).pop(p.path),
            ),
          ],
        ],
      ),
    );
    if (to != null && context.mounted) context.go(to);
  }
}
