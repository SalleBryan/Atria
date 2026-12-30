import 'package:flutter/material.dart';

import '../patient/data.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import 'hours_rules.dart';

/// A day drawn on the hours it shares with the others beside it: what is
/// worked, what is taken out of it, and now. What is beside it says the same
/// in words, so a screen reader passes it over.
class DayLane extends StatelessWidget {
  const DayLane({super.key, required this.span, this.start, this.end, this.off = const [], this.now = false});
  final Span span;
  final String? start;
  final String? end;
  final List<({String from, String to})> off;
  final bool now;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final works = start == null || end == null ? null : placeOf(span, toMinutes(start!), toMinutes(end!));
    final at = toMinutes(ClinicClock.time(DateTime.now()));
    Widget part(({double left, double width}) place, double wide, Color color) => AnimatedPositioned(
      duration: MediaQuery.disableAnimationsOf(context) ? Duration.zero : AtriaMotion.spatialDefaultDuration,
      curve: Curves.easeOutCubic,
      left: place.left * wide,
      width: place.width * wide,
      top: 0,
      bottom: 0,
      child: DecoratedBox(
        decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(5)),
      ),
    );
    return ExcludeSemantics(
      child: SizedBox(
        height: 16,
        child: LayoutBuilder(
          builder: (context, box) => Stack(
            clipBehavior: Clip.none,
            children: [
              Positioned.fill(
                top: 3,
                bottom: 3,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(5),
                  child: ColoredBox(
                    color: look.hair,
                    child: Stack(
                      children: [
                        if (works != null) part(works, box.maxWidth, look.next),
                        if (works != null)
                          for (final t in off)
                            if (placeOf(span, toMinutes(t.from), toMinutes(t.to)) case final place?)
                              part(place, box.maxWidth, look.off),
                      ],
                    ),
                  ),
                ),
              ),
              if (now && at > span.from && at < span.to)
                Positioned(
                  left: (at - span.from) / (span.to - span.from) * box.maxWidth - 2,
                  top: 0,
                  bottom: 0,
                  width: 4,
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: look.navy,
                      borderRadius: BorderRadius.circular(2),
                      border: Border.all(color: look.card),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The hours over a list of days, on the same scale as their lanes.
class LaneHours extends StatelessWidget {
  const LaneHours(this.span, {super.key});
  final Span span;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: MediaQuery.withNoTextScaling(
      child: SizedBox(
        height: 16,
        child: LayoutBuilder(
          builder: (context, box) => Stack(
            clipBehavior: Clip.none,
            children: [
              for (final at in hoursOn(span))
                Positioned(
                  left: (at - span.from) / (span.to - span.from) * box.maxWidth,
                  child: Text('${ClinicClock.two(at ~/ 60)}:00', style: Words.small(context.look.detail)),
                ),
            ],
          ),
        ),
      ),
    ),
  );
}
