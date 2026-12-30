import 'dart:math' as math;
import 'dart:ui' show lerpDouble;

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../theme/look.dart';
import '../ui/icons.dart';
import '../ui/motion.dart';
import 'onboarding_scenes.dart';

/// The moving part of the onboarding: one shape that carries the whole tour.
///
/// It is a portrait, then the card of the ways to be seen, then the phone, then
/// the lock, and it becomes each in turn under the finger: its outline, size and
/// colour are all read from how far the pages have been swiped. The grounds open
/// out from it, and a heartbeat runs behind it from the first page to the last.

/// The pages the phone stands on: its screen changes there, not its shape.
const phoneFrom = 2;
const phoneTo = 4;

/// The four things the shape is, whichever page is up: 0 the portrait, 1 the
/// card, 2 the phone, 3 the lock.
double stationAt(double place) => place <= phoneFrom ? place : math.max(phoneFrom.toDouble(), place - 2);

/// How much of itself a thing [far] pages away still shows.
double _near(double far, [double speed = 2.2]) => (1 - far.abs() * speed).clamp(0.0, 1.0);

/* --------------------------------------------------------------- the outline */

class _Outline {
  const _Outline.blob(this.rect, this.lobes, this.depth, this.spin, this.fill) : radius = 0;
  const _Outline.box(this.rect, this.radius, this.fill) : lobes = 0, depth = 0, spin = 0;
  final Rect rect;
  final int lobes;
  final double depth;

  /// How fast a soft shape turns, in radians a second.
  final double spin;
  final double radius;
  final Color fill;

  bool get turns => lobes > 0;

  /// Where a ray at [angle] leaves the shape, from its middle.
  Offset edge(double angle, double time) {
    if (turns) {
      final r = rect.shortestSide / 2 * (1 - depth + depth * math.cos(lobes * (angle + time * spin)));
      return Offset(math.cos(angle), math.sin(angle)) * r;
    }
    final (w, h) = (rect.width / 2, rect.height / 2);
    // The rays are spread as on an ellipse, so a tall box gets its share at both ends.
    final to = Offset(math.cos(angle) * w, math.sin(angle) * h);
    final ray = to / to.distance;
    final (x, y) = (ray.dx.abs(), ray.dy.abs());
    final reach = math.min(x < 1e-6 ? double.infinity : w / x, y < 1e-6 ? double.infinity : h / y);
    if (x * reach <= w - radius || y * reach <= h - radius) return ray * reach;
    final corner = Offset(w - radius, h - radius);
    final along = corner.dx * x + corner.dy * y;
    final left = along * along - (corner.distanceSquared - radius * radius);
    return ray * (along + math.sqrt(math.max(0, left)));
  }
}

Path _between(_Outline a, _Outline b, double t, double time, Size size) {
  final middle = size.center(Offset.zero);
  if (t == 0 && !a.turns) {
    return Path()..addRRect(RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(a.radius)));
  }
  final path = Path();
  const n = 180;
  for (var k = 0; k < n; k++) {
    final angle = k / n * 2 * math.pi;
    final p = middle + Offset.lerp(a.edge(angle, time), b.edge(angle, time), t)!;
    k == 0 ? path.moveTo(p.dx, p.dy) : path.lineTo(p.dx, p.dy);
  }
  return path..close();
}

class _Clip extends CustomClipper<Path> {
  _Clip(this.a, this.b, this.t, this.time) : super(reclip: a.turns || (t > 0 && b.turns) ? time : null);
  final _Outline a;
  final _Outline b;
  final double t;
  final ValueListenable<double> time;

  @override
  Path getClip(Size size) => _between(a, b, t, time.value, size);

  @override
  bool shouldReclip(_Clip old) => old.t != t || old.a.rect != a.rect || old.b.rect != b.rect || old.a.fill != a.fill;
}

class _Shadow extends CustomPainter {
  _Shadow(this.a, this.b, this.t, this.time) : super(repaint: a.turns || (t > 0 && b.turns) ? time : null);
  final _Outline a;
  final _Outline b;
  final double t;
  final ValueListenable<double> time;

  @override
  void paint(Canvas canvas, Size size) => canvas.drawPath(
    _between(a, b, t, time.value, size).shift(const Offset(0, 20)),
    Paint()
      ..color = const Color(0x4D081C50)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 22),
  );

  @override
  bool shouldRepaint(_Shadow old) => old.t != t || old.a.rect != a.rect || old.b.rect != b.rect;
}

/* ----------------------------------------------------------------- the stage */

class TourStage extends StatelessWidget {
  const TourStage({
    super.key,
    required this.stage,
    required this.place,
    required this.at,
    required this.time,
    required this.pages,
  });

  /// The room it has on the page.
  final Rect stage;

  /// How far the pages have been swiped, and the one being read.
  final double place;
  final int at;
  final ValueListenable<double> time;
  final PageController pages;

  static double _photo(Rect stage) => math.min(math.min(stage.height * .82, stage.width * .8), 460);
  static double _lock(Rect stage) => math.min(math.min(stage.height * .7, stage.width * .6), 300);

  /// The phone in full where there is the height; else its foot goes down
  /// behind the words.
  static bool _whole(Rect stage) => stage.height >= 540;
  static Rect phoneIn(Rect stage) {
    final whole = _whole(stage);
    final scale = whole
        ? math.min(stage.height / (PhoneBody.size.height + 24), 1.3)
        : (stage.height / 440).clamp(.78, 1.0);
    final size = PhoneBody.size * scale;
    return whole
        ? Rect.fromCenter(center: stage.center, width: size.width, height: size.height)
        : Rect.fromLTWH(stage.center.dx - size.width / 2, stage.top + 8, size.width, size.height);
  }

  static List<_Outline> _outlines(BuildContext context, Rect stage, double station) {
    final card = WaysCard.sizeIn(context, stage.width);
    final fit = math.min(1.0, stage.height / card.height);
    final phone = phoneIn(stage);
    Rect square(double side) => Rect.fromCenter(center: stage.center, width: side, height: side);
    return [
      _Outline.blob(square(_photo(stage)), 5, .038, .1, const Color(0xFFB4B6BC)),
      _Outline.box(
        Rect.fromCenter(center: stage.center, width: card.width * fit, height: card.height * fit),
        32 * fit,
        const Color(0xFFFFFFFF),
      ),
      _Outline.box(
        phone,
        PhoneBody.corner * phone.width / PhoneBody.size.width,
        // Its screen's own colour on either side, seen only as it is becoming a phone.
        station < 2 ? const Color(0xFFDFEAFD) : const Color(0xFF123A8C),
      ),
      _Outline.blob(square(_lock(stage)), 8, .07, .2, const Color(0xFF2461DB)),
    ];
  }

  /// The middle of the shape: the grounds open from here and the pulse runs through it.
  static Offset heart(BuildContext context, Rect stage, double place) {
    final all = _outlines(context, stage, stationAt(place));
    final q = stationAt(place).clamp(0.0, 3.0);
    final i = q.floor().clamp(0, 2);
    Offset middle(_Outline o) => Offset(o.rect.center.dx, math.min(o.rect.center.dy, stage.center.dy));
    return Offset.lerp(middle(all[i]), middle(all[i + 1]), q - i)!;
  }

  @override
  Widget build(BuildContext context) {
    final all = _outlines(context, stage, stationAt(place));
    final q = stationAt(place).clamp(0.0, 3.0);
    final i = q.floor().clamp(0, 2);
    final t = q - i;
    final (a, b) = (all[i], all[i + 1]);
    final rect = Rect.lerp(a.rect, b.rect, t)!;
    // It leans into the turn, and is flat again when it arrives.
    final lean = math.sin(t * math.pi) * .3;
    final coming = Curves.easeInOut.transform(((t - .15) / .6).clamp(0.0, 1.0));
    // The old one goes once it is covered: the shapes differ, and its ends would show.
    final leaving = 1 - ((t - .6) / .2).clamp(0.0, 1.0);
    final foot = _whole(stage) ? 0.0 : _near(q - 2, 1);

    return Stack(
      fit: StackFit.expand,
      clipBehavior: Clip.none,
      children: [
        // The pages are swiped by the pictures as well as by the words.
        Positioned.fromRect(
          rect: stage,
          child: _Swipe(pages: pages, child: const SizedBox.expand()),
        ),
        // Round the portrait, and behind the lock.
        if (_near(q, 1) > 0) _around(all[0].rect, 1.16, q, CustomPaint(painter: OrbitPainter(time))),
        if (_near(q - 3, 1) > 0) _around(all[3].rect, 1.4, q - 3, CustomPaint(painter: HaloPainter(time))),
        ShaderMask(
          blendMode: BlendMode.dstIn,
          shaderCallback: (page) => LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [const Color(0xFF000000), Color.fromRGBO(0, 0, 0, 1 - foot)],
            stops: [((stage.bottom - 96) / page.height).clamp(0.0, 1.0), (stage.bottom / page.height).clamp(0.0, 1.0)],
          ).createShader(page),
          child: Stack(
            fit: StackFit.expand,
            children: [
              Positioned.fromRect(
                rect: rect,
                child: IgnorePointer(
                  // Only the card has something to press. A drag anywhere else
                  // falls to the stage behind the shape, or to the words.
                  ignoring: at != 1,
                  child: _Swipe(
                    pages: pages,
                    child: ExcludeSemantics(
                      excluding: at != 1,
                      child: _Bob(
                        time: time,
                        child: Transform(
                          alignment: Alignment.center,
                          transform: Matrix4.identity()
                            ..setEntry(3, 2, .0011)
                            ..rotateY(lean),
                          child: PopIn(
                            child: CustomPaint(
                              painter: _Shadow(a, b, t, time),
                              child: ClipPath(
                                clipper: _Clip(a, b, t, time),
                                child: ColoredBox(
                                  color: Color.lerp(a.fill, b.fill, coming)!,
                                  child: Stack(
                                    fit: StackFit.expand,
                                    children: [
                                      for (final (n, outline) in all.indexed)
                                        if (n == i || n == i + 1 && coming > 0)
                                          Opacity(
                                            opacity: n == i ? leaving : coming,
                                            child: OverflowBox(
                                              alignment: n == 2 ? Alignment.topCenter : Alignment.center,
                                              minWidth: 0,
                                              minHeight: 0,
                                              maxWidth: double.infinity,
                                              maxHeight: double.infinity,
                                              child: Transform.scale(
                                                alignment: n == 2 ? Alignment.topCenter : Alignment.center,
                                                scale: rect.width / outline.rect.width,
                                                child: SizedBox.fromSize(
                                                  size: outline.rect.size,
                                                  child: _inside(context, n, outline.rect.size),
                                                ),
                                              ),
                                            ),
                                          ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
        ..._beside(all),
      ],
    );
  }

  Widget _inside(BuildContext context, int station, Size size) => switch (station) {
    0 => const PortraitBody(),
    1 => FittedBox(
      child: WaysCard(width: WaysCard.sizeIn(context, stage.width).width, playing: at == 1),
    ),
    2 => FittedBox(child: PhoneBody(step: (place - phoneFrom).clamp(0.0, 2.0))),
    _ => LockBody(size: size.width),
  };

  Widget _around(Rect shape, double by, double far, Widget child) => Positioned.fromRect(
    rect: Rect.fromCenter(center: shape.center, width: shape.width * by, height: shape.height * by),
    child: IgnorePointer(
      child: Opacity(
        opacity: _near(far, 1.5),
        child: Transform.scale(scale: 1 + far.abs() * .7, child: child),
      ),
    ),
  );

  /// The small things that float beside the shape, each on its own page. They
  /// come from further off than the shape does, so the page has depth.
  List<Widget> _beside(List<_Outline> all) {
    final photo = all[0].rect;
    final phone = all[2].rect;
    final lock = all[3].rect;
    // How far down the phone a sign hangs, but never down among the words.
    double down(double by) => math.min(phone.top + phone.height * by, stage.bottom - 56);
    Widget one(int page, Offset middle, Widget child, {double from = 170, double phase = 0}) {
      final far = page - place;
      if (_near(far) == 0) return const SizedBox.shrink();
      return Positioned(
        left: middle.dx,
        top: middle.dy,
        child: IgnorePointer(
          child: ExcludeSemantics(
            child: MediaQuery.withNoTextScaling(
              child: FractionalTranslation(
                translation: const Offset(-.5, -.5),
                child: Transform.translate(
                  offset: Offset(far * from, far.abs() * 40),
                  child: Transform.scale(
                    scale: .55 + .45 * _near(far),
                    child: Opacity(
                      opacity: _near(far),
                      child: _Bob(time: time, phase: phase, reach: 5, child: child),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    }

    // Mostly off the phone, so they hide little of it, and never off the page.
    final left = math.max(phone.left - 10, stage.left + 36);
    final right = math.min(phone.right + 10, stage.right - 36);
    final wide = math.min(stage.width - 32, math.max(lock.width * 2, 330.0));
    return [
      one(0, Offset(photo.center.dx, photo.bottom - 8), const PopIn(delay: 420, child: VisitCard()), phase: 1),
      one(2, Offset(right, down(.5)), SignBadge(icon: 'search', time: time, seed: 0), phase: 2),
      one(3, Offset(left, down(.47)), SignBadge(icon: 'checkMark', time: time, seed: 1), phase: 3),
      one(4, Offset(right, down(.57)), BellBadge(time: time), phase: 4),
      one(
        5,
        Offset(stage.center.dx - wide / 2 + 104, lock.top + lock.height * .06),
        NoteChip(icon: 'user', text: tr('Only you and your clinician')),
        from: 240,
        phase: 1,
      ),
      one(
        5,
        Offset(stage.center.dx + wide / 2 - 118, lock.bottom - lock.height * .04),
        NoteChip(icon: 'clock', text: tr('Deleted 90 days after the visit')),
        from: 110,
        phase: 3.4,
      ),
    ];
  }
}

/// A slow rise and fall, so nothing on the page is ever quite still.
class _Bob extends StatelessWidget {
  const _Bob({required this.time, required this.child, this.phase = 0, this.reach = 4});
  final ValueListenable<double> time;
  final double phase;
  final double reach;
  final Widget child;

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
    valueListenable: time,
    builder: (context, now, child) =>
        Transform.translate(offset: Offset(0, math.sin(now * 1.15 + phase) * reach), child: child),
    child: child,
  );
}

/// Passes a sideways drag on to the pages underneath.
class _Swipe extends StatefulWidget {
  const _Swipe({required this.pages, required this.child});
  final PageController pages;
  final Widget child;

  @override
  State<_Swipe> createState() => _SwipeState();
}

class _SwipeState extends State<_Swipe> {
  Drag? drag;

  @override
  Widget build(BuildContext context) => GestureDetector(
    behavior: HitTestBehavior.opaque,
    excludeFromSemantics: true,
    onHorizontalDragStart: (d) => drag = widget.pages.position.drag(d, () => drag = null),
    onHorizontalDragUpdate: (d) => drag?.update(d),
    onHorizontalDragEnd: (d) => drag?.end(d),
    onHorizontalDragCancel: () => drag?.cancel(),
    child: widget.child,
  );
}

/* ------------------------------------------------------- behind everything */

/// The ground of one page opening out over the one before it, from the shape.
class Opening extends CustomClipper<Path> {
  const Opening(this.from, this.t);
  final Offset from;
  final double t;

  @override
  Path getClip(Size size) {
    final far = [
      Offset.zero,
      size.topRight(Offset.zero),
      size.bottomLeft(Offset.zero),
      size.bottomRight(Offset.zero),
    ].map((corner) => (corner - from).distance).reduce(math.max);
    // It has reached the foot by half way, when the buttons take its colours.
    return Path()..addOval(Rect.fromCircle(center: from, radius: far * math.pow(math.min(1, t * 2), 1.3).toDouble()));
  }

  @override
  bool shouldReclip(Opening old) => old.t != t || old.from != from;
}

/// Two soft lights that wander, further than the page does when it is swiped.
class LightPainter extends CustomPainter {
  LightPainter(this.time, this.place, this.dark) : super(repaint: time);
  final ValueListenable<double> time;
  final double place;

  /// 1 on a deep ground, 0 on a pale one, between them on the way.
  final double dark;

  @override
  void paint(Canvas canvas, Size size) {
    final now = time.value;
    void light(double x, double y, double r, Color color) {
      final at = Offset(size.width * x, size.height * y);
      final circle = Rect.fromCircle(center: at, radius: size.longestSide * r);
      canvas.drawRect(
        circle,
        Paint()..shader = RadialGradient(colors: [color, color.withValues(alpha: 0)]).createShader(circle),
      );
    }

    light(
      .92 - place * .13 + math.sin(now * .23) * .1,
      .1 + math.cos(now * .19) * .05,
      .38,
      Color.lerp(const Color(0x662461DB), const Color(0x38FFFFFF), dark)!.withValues(alpha: .2),
    );
    light(
      -.02 + place * .16 + math.cos(now * .17) * .12,
      .5 + math.sin(now * .21) * .08,
      .34,
      Color.lerp(const Color(0xFF9DBFFA), const Color(0xFF6D9EF4), dark)!.withValues(alpha: lerpDouble(.34, .3, dark)),
    );
  }

  @override
  bool shouldRepaint(LightPainter old) => old.place != place || old.dark != dark;
}

/// The mark's own heartbeat, drawn across the page and through every page: a
/// faint line, and a light that runs along it.
class PulsePainter extends CustomPainter {
  PulsePainter(this.time, this.place, this.y, this.dark) : super(repaint: time);
  final ValueListenable<double> time;
  final double place;
  final double y;
  final double dark;

  static const _every = 360.0;

  /// One beat (web/src/assets/landing-pulse.svg): along, up, and down.
  static const _beat = [
    Offset(140, 0),
    Offset(164, -46),
    Offset(190, 46),
    Offset(212, -20),
    Offset(230, 18),
    Offset(252, 0),
  ];

  @override
  void paint(Canvas canvas, Size size) {
    final shift = -(place * _every * .5) % _every - _every;
    canvas.clipRect(Offset.zero & size);
    final line = Path()..moveTo(shift, y);
    for (var x = shift; x < size.width + _every; x += _every) {
      for (final p in _beat) {
        line.lineTo(x + p.dx, y + p.dy);
      }
      line.lineTo(x + _every, y);
    }
    final ink = Color.lerp(const Color(0xFF2461DB), const Color(0xFFFFFFFF), dark)!;
    final stroke = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.6
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    // It fades in from its near end, where the words may be.
    canvas.drawPath(
      line,
      stroke
        ..shader = LinearGradient(colors: [ink.withValues(alpha: 0), ink.withValues(alpha: .15)])
            .createShader(Rect.fromLTWH(0, y - 50, 90, 100)),
    );
    final head = (time.value / 2.8 % 1) * (size.width + 360) - 60;
    canvas.drawPath(
      line,
      stroke
        ..shader = LinearGradient(
          colors: [ink.withValues(alpha: 0), ink.withValues(alpha: .85), ink.withValues(alpha: 0)],
          stops: const [0, .92, 1],
        ).createShader(Rect.fromLTRB(head - 200, y - 50, head, y + 50)),
    );
  }

  @override
  bool shouldRepaint(PulsePainter old) => old.place != place || old.y != y || old.dark != dark;
}

/// A dashed ring that turns, with a light going round on it.
class OrbitPainter extends CustomPainter {
  OrbitPainter(this.time) : super(repaint: time);
  final ValueListenable<double> time;

  @override
  void paint(Canvas canvas, Size size) {
    final now = time.value;
    final circle = Offset.zero & size;
    final dash = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.3
      ..color = const Color(0x8CFFFFFF);
    const dashes = 110;
    for (var i = 0; i < dashes; i++) {
      canvas.drawArc(circle, now * .1 + i * 2 * math.pi / dashes, math.pi / dashes * 1.2, false, dash);
    }
    for (final (start, r) in const [(-.9, 6.0), (2.4, 4.0)]) {
      final angle = start - now * .35;
      final at = circle.center + Offset(math.cos(angle), math.sin(angle)) * size.width / 2;
      canvas
        ..drawCircle(at, r * 2.4, Paint()..color = const Color(0x33FFFFFF))
        ..drawCircle(at, r, Paint()..color = const Color(0xFFFFFFFF));
    }
  }

  @override
  bool shouldRepaint(OrbitPainter old) => false;
}

/// Soft shapes that turn against each other and breathe behind the lock.
class HaloPainter extends CustomPainter {
  HaloPainter(this.time) : super(repaint: time);
  final ValueListenable<double> time;

  @override
  void paint(Canvas canvas, Size size) {
    final now = time.value;
    for (final (i, alpha) in const [.05, .09].indexed) {
      final grow = (i == 0 ? 1.0 : .87) + math.sin(now * .9 + i * 1.8) * .025;
      canvas
        ..save()
        ..translate(size.width / 2 * (1 - grow), size.height / 2 * (1 - grow))
        ..scale(grow)
        ..drawPath(
          blobPath(size, 0, const [(8, .06)], (i == 0 ? -1 : 1) * now * .14 + i),
          Paint()..color = Color.fromRGBO(255, 255, 255, alpha),
        )
        ..restore();
    }
  }

  @override
  bool shouldRepaint(HaloPainter old) => false;
}

/* ------------------------------------------------------- the floating pieces */

/// A sign in a soft shape that turns round it.
class SignBadge extends StatelessWidget {
  const SignBadge({super.key, required this.icon, required this.time, required this.seed});
  final String icon;
  final ValueListenable<double> time;
  final int seed;

  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: 66,
    child: Stack(
      alignment: Alignment.center,
      children: [
        Positioned.fill(child: CustomPaint(painter: _BadgePainter(time, seed == 0 ? 6 : 4, seed == 0 ? .07 : .1))),
        AtriaIcon(icon, size: 26, color: const Color(0xFFFFFFFF)),
      ],
    ),
  );
}

class _BadgePainter extends CustomPainter {
  _BadgePainter(this.time, this.lobes, this.depth) : super(repaint: time);
  final ValueListenable<double> time;
  final int lobes;
  final double depth;

  @override
  void paint(Canvas canvas, Size size) {
    final shape = blobPath(size, 0, [(lobes, depth)], time.value * .5);
    canvas
      ..drawPath(
        shape.shift(const Offset(0, 9)),
        Paint()
          ..color = const Color(0x590B2462)
          ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 11),
      )
      ..drawPath(shape, Paint()..shader = Look.day.mark.createShader(Offset.zero & size));
  }

  @override
  bool shouldRepaint(_BadgePainter old) => false;
}

/// The bell, which rings every few seconds and sends its rings out.
class BellBadge extends StatelessWidget {
  const BellBadge({super.key, required this.time});
  final ValueListenable<double> time;

  static const _every = 2.8;

  @override
  Widget build(BuildContext context) => CustomPaint(
    painter: _RingsPainter(time),
    child: SizedBox.square(
      dimension: 66,
      child: Stack(
        alignment: Alignment.center,
        children: [
          Positioned.fill(child: CustomPaint(painter: _BadgePainter(time, 9, .045))),
          ValueListenableBuilder(
            valueListenable: time,
            builder: (context, now, bell) {
              final since = now % _every;
              final swing = since < 1.1 ? math.sin(since * 26) * .32 * (1 - since / 1.1) : 0.0;
              return Transform.rotate(angle: swing, alignment: const Alignment(0, -.9), child: bell);
            },
            child: const AtriaIcon('bell', size: 27, color: Color(0xFFFFFFFF)),
          ),
        ],
      ),
    ),
  );
}

class _RingsPainter extends CustomPainter {
  _RingsPainter(this.time) : super(repaint: time);
  final ValueListenable<double> time;

  @override
  void paint(Canvas canvas, Size size) {
    for (final wait in const [0.0, .35]) {
      final t = ((time.value % BellBadge._every) - wait) / 1.3;
      if (t <= 0 || t >= 1) continue;
      canvas.drawCircle(
        size.center(Offset.zero),
        size.width * (.5 + .55 * Curves.easeOut.transform(t)),
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2.4 * (1 - t) + .4
          ..color = Look.day.next.withValues(alpha: .5 * (1 - t)),
      );
    }
  }

  @override
  bool shouldRepaint(_RingsPainter old) => false;
}
