import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../ui/bottom_bar.dart';
import '../ui/expressive.dart';
import '../ui/layout.dart';
import '../ui/side_rail.dart';
import '../screens/children.dart';
import 'children.dart';
import 'data.dart';

/// The patient app's frame, as the web's (web/src/patient/PatientShell.tsx):
/// on a phone the floating menu with the account in a circle of its own; on a
/// tablet a rail with no box around it, the account at its foot.
class PatientShell extends StatelessWidget {
  const PatientShell({
    super.key,
    required this.child,
    required this.store,
    required this.family,
    required this.location,
    this.initials = '',
  });
  final Widget child;
  final PatientStore store;
  final ChildrenStore family;
  final String location;

  /// The signed-in person's initials, for the way to their account.
  final String initials;

  static List<(String, String, String)> get _places => [
    ('/home', tr('Home'), 'home'),
    ('/find-care', tr('Find care', const [], 'menu'), 'search'),
    ('/visits', tr('My visits'), 'calendar'),
  ];

  @override
  Widget build(BuildContext context) {
    final at = _places.indexWhere((p) => location.startsWith(p.$1));
    final account = location.startsWith('/account');
    // Changing place fades through, as Material swaps top-level screens.
    final page = FadeThrough(id: account ? 'account' : at, child: child);
    final menu = ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final state = store.state;
        final ahead = state is DataReady ? upcoming(state.data.appointments).length : 0;
        final places = [
          for (final (path, label, icon) in _places)
            BarPlace(
              label: label,
              icon: icon,
              onTap: () => context.go(path),
              count: path == '/visits' ? ahead : 0,
              countLabel: tr('{0} upcoming', [ahead]),
            ),
        ];
        final me = (face: initials, on: account, onTap: () => context.go('/account'));
        return context.isTablet
            ? SideRail(places: places, at: at, account: me)
            : BottomBar(places: places, at: at, account: me);
      },
    );
    return MenuFrame(
      menu: menu,
      child: Column(
        children: [
          // An account is always one's own.
          if (!account) WhoseVisits(store: family),
          Expanded(child: page),
        ],
      ),
    );
  }
}
