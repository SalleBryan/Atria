import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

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
  const StaffPlace(this.path, this.label, this.icon, {this.about = '', this.also = const []});
  final String path;
  final String label;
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
  const queue = StaffPlace('/console/queue', 'Queue', 'listOrdered', about: "Today's outpatient queue");
  return [
    if (store.queueFirst) queue,
    const StaffPlace(
      '/console',
      'Schedule',
      'calendar',
      about: 'The day and the week',
      also: ['/console/week', '/console/visits'],
    ),
    const StaffPlace('/console/patients', 'Patients', 'users', about: 'The register, and booking for a patient'),
    if (store.runsQueue && !store.queueFirst) queue,
    if (unit)
      const StaffPlace('/console/roster', 'Roster', 'stethoscope', about: 'Who works in the unit, and how full'),
    if (role != StaffRole.admin)
      const StaffPlace('/console/availability', 'Availability', 'clock', about: 'Weekly hours and time off'),
    if (role != StaffRole.clinician)
      const StaffPlace('/console/messages', 'Messages', 'mail', about: 'Reminders and notices, failures first'),
    if (role == StaffRole.manager || role == StaffRole.admin) ...[
      const StaffPlace('/console/reports', 'Reports', 'chart', about: 'Who came, over any period'),
      const StaffPlace('/console/audit', 'Audit log', 'shield', about: 'Who opened and changed what'),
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
      BarPlace place(StaffPlace p) => BarPlace(label: p.label, icon: p.icon, onTap: () => context.go(p.path));
      final page = FadeThrough(id: account.on ? 'account' : at, child: child);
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
            for (final p in shown) place(p),
            if (!fits) BarPlace(label: 'More', icon: 'more', onTap: () => _more(context, rest)),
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
        title: 'More',
        line: 'The rest of the console.',
        pills: [CarePill('Close', kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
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
