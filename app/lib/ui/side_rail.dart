import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import 'bottom_bar.dart';
import 'expressive.dart';
import 'icons.dart';
import 'layout.dart';
import 'widgets.dart';

/// The frame of a place in the menu: on a phone the page over the floating
/// menu, on a tablet the rail with the page beside it.
class MenuFrame extends StatelessWidget {
  const MenuFrame({super.key, required this.menu, required this.child});
  final Widget menu;
  final Widget child;

  @override
  Widget build(BuildContext context) => context.isTablet
      ? Scaffold(
          body: PageBackground(
            child: SafeArea(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  menu,
                  Expanded(child: child),
                ],
              ),
            ),
          ),
        )
      : Scaffold(
          extendBody: true,
          body: PageBackground(child: SafeArea(bottom: false, child: child)),
          bottomNavigationBar: menu,
        );
}

/// A tablet's menu, with no box around it: the mark, the places with a white
/// disc sliding between them, and the account at the foot. [named], each has
/// its name under it, for the many places of the console. They close up where
/// there is little room, before they scroll.
class SideRail extends StatelessWidget {
  const SideRail({super.key, required this.places, required this.at, required this.account, this.named = false});
  final List<BarPlace> places;
  final int at;
  final ({String face, bool on, VoidCallback onTap}) account;
  final bool named;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final disc = named ? 46.0 : 56.0;
    final width = named ? 84.0 : 64.0;
    final least = named ? 66.0 : 58.0;
    Widget place(int i) {
      final it = places[i];
      final ink = i == at ? look.nextInk : look.detail;
      return Semantics(
        selected: i == at,
        child: Pressable(
          onTap: it.onTap,
          radius: named ? 20 : disc / 2,
          scale: .92,
          ink: look.next,
          semanticLabel: it.count > 0 ? '${it.label}, ${it.countLabel}' : it.label,
          builder: (context, _) => SizedBox(
            width: named ? width : disc,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox.square(
                  dimension: disc,
                  child: Center(
                    child: CountBadge(
                      count: it.count,
                      child: AtriaIcon(it.icon, size: named ? 21 : 23, color: ink),
                    ),
                  ),
                ),
                if (named)
                  // The name says again what the reader is told already, so it keeps its size.
                  MediaQuery.withNoTextScaling(
                    child: Text(
                      it.label,
                      maxLines: 1,
                      style: Words.small(ink, weight: i == at ? 700 : 600).copyWith(fontSize: 11.5, height: 1.2),
                    ),
                  ),
              ],
            ),
          ),
        ),
      );
    }

    return Padding(
      padding: EdgeInsets.fromLTRB(named ? 12 : 16, 22, 0, 18),
      child: SizedBox(
        width: width,
        child: Column(
          children: [
            const BrandMark(size: 46),
            SizedBox(height: named ? 22 : 30),
            Expanded(
              child: LayoutBuilder(
                builder: (context, box) {
                  final step = (box.maxHeight / places.length).clamp(least, least + 10);
                  return SingleChildScrollView(
                    clipBehavior: named ? Clip.hardEdge : Clip.none,
                    child: SizedBox(
                      height: step * places.length,
                      child: Stack(
                        clipBehavior: Clip.none,
                        children: [
                          if (at >= 0)
                            AnimatedPositioned(
                              duration: AtriaMotion.spatialDefaultDuration,
                              curve: AtriaMotion.spatialDefault,
                              top: step * at,
                              left: (width - disc) / 2,
                              child: DecoratedBox(
                                decoration: BoxDecoration(
                                  color: look.card,
                                  shape: BoxShape.circle,
                                  boxShadow: look.float,
                                ),
                                child: SizedBox.square(dimension: disc),
                              ),
                            ),
                          for (var i = 0; i < places.length; i++)
                            Positioned(top: step * i, left: named ? 0 : (width - disc) / 2, child: place(i)),
                        ],
                      ),
                    ),
                  );
                },
              ),
            ),
            const SizedBox(height: 12),
            Semantics(
              selected: account.on,
              child: Pressable(
                onTap: account.onTap,
                radius: 28,
                scale: .92,
                ink: look.next,
                semanticLabel: tr('Account'),
                builder: (context, _) => SizedBox.square(
                  dimension: 56,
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
