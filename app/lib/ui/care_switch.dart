import 'package:flutter/material.dart';

import '../theme/look.dart';
import '../theme/tokens.dart';
import 'expressive.dart';
import 'icons.dart';

/// On or off, at once: Material's switch in the app's own colours. The thumb
/// grows as it is pressed and carries a tick where it is on.
class CareSwitch extends StatelessWidget {
  const CareSwitch({super.key, required this.label, required this.on, required this.onChanged});

  /// What it turns on, for who hears the page.
  final String label;
  final bool on;
  final ValueChanged<bool>? onChanged;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Semantics(
      toggled: on,
      child: Pressable(
        onTap: onChanged == null ? null : () => onChanged!(!on),
        radius: 16,
        scale: 1,
        ink: look.next,
        semanticLabel: label,
        builder: (context, pressed) {
          final thumb = pressed ? 28.0 : (on ? 24.0 : 16.0);
          return Padding(
            // The switch is 32 high; what is pressed is 48.
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: AnimatedContainer(
              duration: AtriaMotion.effectsDefaultDuration,
              width: 52,
              height: 32,
              alignment: on ? Alignment.centerRight : Alignment.centerLeft,
              padding: EdgeInsets.symmetric(horizontal: (32 - thumb) / 2 - 2),
              decoration: BoxDecoration(
                color: on ? look.next : look.ground,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: on ? look.next : look.edge, width: 2),
              ),
              child: AnimatedContainer(
                duration: AtriaMotion.spatialFastDuration,
                curve: Curves.easeOutCubic,
                width: thumb,
                height: thumb,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: on ? look.onNext : look.edge, shape: BoxShape.circle),
                child: on ? AtriaIcon('checkMark', size: 14, color: look.next) : null,
              ),
            ),
          );
        },
      ),
    );
  }
}
