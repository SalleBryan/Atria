import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../theme/look.dart';
import '../theme/tokens.dart';
import '../ui/bottom_bar.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart';
import 'data.dart';

/// The patient app's frame, as the web's (web/src/patient/PatientShell.tsx):
/// on a phone the floating menu with the account in a circle of its own; on a
/// tablet a rail with no box around it, the account at its foot.
class PatientShell extends StatelessWidget {
  const PatientShell({super.key, required this.child, required this.store, required this.location, this.initials = ''});
  final Widget child;
  final PatientStore store;
  final String location;

  /// The signed-in person's initials, for the way to their account.
  final String initials;

  static const _places = [
    ('/home', 'Home', 'home'),
    ('/find-care', 'Find care', 'search'),
    ('/visits', 'My visits', 'calendar'),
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
              countLabel: '$ahead upcoming',
            ),
        ];
        final me = (face: initials, on: account, onTap: () => context.go('/account'));
        return context.isTablet
            ? _Rail(places: places, at: at, account: me)
            : BottomBar(places: places, at: at, account: me);
      },
    );
    if (context.isTablet) {
      return Scaffold(
        body: PageBackground(
          child: SafeArea(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                menu,
                Expanded(child: page),
              ],
            ),
          ),
        ),
      );
    }
    return Scaffold(
      extendBody: true,
      body: PageBackground(child: SafeArea(bottom: false, child: page)),
      bottomNavigationBar: menu,
    );
  }
}

/// The tablet's rail: the mark, the places with a white disc sliding between
/// them, and the account at the foot.
class _Rail extends StatelessWidget {
  const _Rail({required this.places, required this.at, required this.account});
  final List<BarPlace> places;
  final int at;
  final ({String face, bool on, VoidCallback onTap}) account;

  static const _size = 56.0;
  static const _step = 68.0;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    Widget disc() => DecoratedBox(
      decoration: BoxDecoration(color: look.card, shape: BoxShape.circle, boxShadow: look.float),
      child: const SizedBox.square(dimension: _size),
    );
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 22, 0, 18),
      child: SizedBox(
        width: 64,
        child: Column(
          children: [
            const BrandMark(size: 46),
            const SizedBox(height: 30),
            Expanded(
              child: SingleChildScrollView(
                clipBehavior: Clip.none,
                child: SizedBox(
                  height: _step * places.length,
                  child: Stack(
                    clipBehavior: Clip.none,
                    children: [
                      if (at >= 0)
                        AnimatedPositioned(
                          duration: AtriaMotion.spatialDefaultDuration,
                          curve: AtriaMotion.spatialDefault,
                          top: _step * at,
                          left: 4,
                          child: disc(),
                        ),
                      for (final (i, place) in places.indexed)
                        Positioned(
                          top: _step * i,
                          left: 4,
                          child: Semantics(
                            selected: i == at,
                            child: Pressable(
                              onTap: place.onTap,
                              radius: _size / 2,
                              scale: .92,
                              ink: look.next,
                              semanticLabel: place.count > 0 ? '${place.label}, ${place.countLabel}' : place.label,
                              builder: (context, _) => SizedBox.square(
                                dimension: _size,
                                child: Center(
                                  child: CountBadge(
                                    count: place.count,
                                    child: AtriaIcon(place.icon, size: 23, color: i == at ? look.nextInk : look.detail),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
            const SizedBox(height: 12),
            Semantics(
              selected: account.on,
              child: Pressable(
                onTap: account.onTap,
                radius: _size / 2,
                scale: .92,
                ink: look.next,
                semanticLabel: 'Account',
                builder: (context, _) => SizedBox.square(
                  dimension: _size,
                  child: Center(child: AccountFace(account.face, on: account.on)),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
