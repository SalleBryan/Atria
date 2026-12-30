import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import 'expressive.dart';
import 'icons.dart';

/// A place in the menu, and how many things wait there.
class BarPlace {
  const BarPlace({required this.label, required this.icon, required this.onTap, this.count = 0, this.countLabel});
  final String label;
  final String icon;
  final VoidCallback onTap;
  final int count;

  /// How the count is read aloud, such as "3 upcoming".
  final String? countLabel;
}

/// A phone's menu (web/src/components/BottomBar.tsx): the places in a floating
/// pill, and the account in a circle of its own at the end. The mark slides to
/// the chosen place. The page fades out under it rather than being cut.
class BottomBar extends StatelessWidget {
  const BottomBar({super.key, required this.places, required this.at, required this.account});
  final List<BarPlace> places;

  /// Which place is chosen; -1 for none, as when the account is open.
  final int at;
  final ({String face, bool on, VoidCallback onTap}) account;

  static const _height = 64.0;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    Widget floating({required double radius, required Widget child}) => DecoratedBox(
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(radius), boxShadow: look.float),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(radius),
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 10, sigmaY: 10),
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: look.card.withValues(alpha: .92),
              borderRadius: BorderRadius.circular(radius),
              border: Border.all(color: look.card),
            ),
            child: child,
          ),
        ),
      ),
    );

    final small = MediaQuery.sizeOf(context).width < 360;
    return Stack(
      children: [
        Positioned.fill(
          child: IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [look.ground.withValues(alpha: 0), look.ground],
                  stops: const [0, .76],
                ),
              ),
            ),
          ),
        ),
        SafeArea(
          top: false,
          minimum: const EdgeInsets.only(bottom: 14),
          child: Padding(
            padding: EdgeInsets.fromLTRB(small ? 10 : 16, 28, small ? 10 : 16, 0),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Flexible(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 440),
                    child: floating(
                      radius: _height / 2,
                      child: SizedBox(
                        height: _height,
                        child: Padding(
                          padding: const EdgeInsets.all(5),
                          child: Stack(
                            children: [
                              AnimatedOpacity(
                                opacity: at < 0 ? 0 : 1,
                                duration: AtriaMotion.effectsDefaultDuration,
                                child: AnimatedAlign(
                                  duration: AtriaMotion.spatialDefaultDuration,
                                  curve: AtriaMotion.spatialDefault,
                                  alignment: Alignment(
                                    places.length < 2 ? 0 : (at < 0 ? 0 : at) * 2 / (places.length - 1) - 1,
                                    0,
                                  ),
                                  child: FractionallySizedBox(
                                    widthFactor: 1 / places.length,
                                    heightFactor: 1,
                                    child: DecoratedBox(
                                      decoration: BoxDecoration(
                                        color: look.soft,
                                        borderRadius: BorderRadius.circular(27),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  for (final (i, place) in places.indexed)
                                    Expanded(
                                      child: _Place(place: place, on: i == at),
                                    ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                SizedBox(width: small ? 6 : 10),
                Semantics(
                  selected: account.on,
                  child: Pressable(
                    onTap: account.onTap,
                    radius: _height / 2,
                    scale: .94,
                    ink: look.next,
                    semanticLabel: tr('Account'),
                    builder: (context, _) => floating(
                      radius: _height / 2,
                      child: SizedBox.square(
                        dimension: _height,
                        child: Center(child: AccountFace(account.face, on: account.on)),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// The signed-in person's initials in a circle; filled while their account is open.
class AccountFace extends StatelessWidget {
  const AccountFace(this.initials, {super.key, required this.on, this.size = 44});
  final String initials;
  final bool on;
  final double size;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final ink = on ? look.onNext : look.onSoft;
    return ExcludeSemantics(
      child: AnimatedContainer(
        duration: AtriaMotion.effectsDefaultDuration,
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: on ? look.next : look.soft, shape: BoxShape.circle),
        child: initials.isEmpty
            ? AtriaIcon('user', size: size * .42, color: ink)
            : MediaQuery.withNoTextScaling(
                child: Text(initials, style: Words.name(ink).copyWith(fontSize: size * .34)),
              ),
      ),
    );
  }
}

class _Place extends StatelessWidget {
  const _Place({required this.place, required this.on});
  final BarPlace place;
  final bool on;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final ink = on ? look.nextInk : look.detail;
    return Semantics(
      selected: on,
      child: Pressable(
        onTap: place.onTap,
        radius: 27,
        scale: .94,
        ink: look.next,
        semanticLabel: place.count > 0 ? '${place.label}, ${place.countLabel ?? place.count}' : place.label,
        builder: (context, pressed) => ExcludeSemantics(
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              CountBadge(
                count: place.count,
                child: SizedBox.square(
                  dimension: 22,
                  child: Center(child: AtriaIcon(place.icon, size: 20, color: ink)),
                ),
              ),
              const SizedBox(height: 3),
              // The bar's height is fixed, so its words grow only a little.
              MediaQuery.withClampedTextScaling(
                maxScaleFactor: 1.15,
                child: AnimatedDefaultTextStyle(
                  duration: AtriaMotion.effectsDefaultDuration,
                  style: Words.small(ink).copyWith(fontSize: 11.5, height: 14 / 11.5),
                  maxLines: 1,
                  softWrap: false,
                  overflow: TextOverflow.fade,
                  child: Text(place.label),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Material 3's badge on an icon's corner; nothing when the count is nought.
class CountBadge extends StatelessWidget {
  const CountBadge({super.key, required this.count, required this.child});
  final int count;
  final Widget child;

  @override
  Widget build(BuildContext context) => Badge(
    isLabelVisible: count > 0,
    backgroundColor: context.look.badMark,
    textColor: context.look.onNext,
    label: MediaQuery.withClampedTextScaling(
      maxScaleFactor: 1.15,
      child: Pop(value: count, child: Text(count > 99 ? '99+' : '$count')),
    ),
    offset: const Offset(6, -5),
    child: child,
  );
}
