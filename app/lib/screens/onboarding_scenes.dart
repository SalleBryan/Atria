import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/motion.dart';

/// What the onboarding's shape holds on each page (onboarding_stage.dart): the
/// landing page's own pictures (Landing.tsx, LandingMore.tsx), acting out what
/// the words say. They are illustrations of the app, nobody's visits.

const _white = Color(0xFFFFFFFF);
const _pale = Color(0xFFB9D0FB);
const _d = Look.day;

const _lifted = [BoxShadow(offset: Offset(0, 18), blurRadius: 36, spreadRadius: -8, color: Color(0x59081C50))];

/// True some time after [on], so a scene can act once it has arrived.
class _After extends StatefulWidget {
  const _After({required this.on, required this.builder, this.wait = const Duration(milliseconds: 700)});
  final bool on;
  final Duration wait;
  final Widget Function(BuildContext context, bool done) builder;

  @override
  State<_After> createState() => _AfterState();
}

class _AfterState extends State<_After> {
  Timer? timer;
  bool done = false;

  void _start() {
    timer?.cancel();
    if (widget.on) {
      timer = Timer(widget.wait, () => setState(() => done = true));
    } else {
      done = false;
    }
  }

  @override
  void initState() {
    super.initState();
    _start();
  }

  @override
  void didUpdateWidget(_After old) {
    super.didUpdateWidget(old);
    if (old.on != widget.on) _start();
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.builder(context, done);
}

/* ---------------------------------------------------------------- the hero */

/// The portrait, settling back very slowly.
class PortraitBody extends StatelessWidget {
  const PortraitBody({super.key});

  @override
  Widget build(BuildContext context) {
    final photo = Image.asset(
      'assets/photos/doctor-coat.webp',
      fit: BoxFit.cover,
      alignment: Alignment.topCenter,
      excludeFromSemantics: true,
    );
    if (reduceMotion(context)) return photo;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 1.18, end: 1),
      duration: const Duration(seconds: 6),
      curve: Curves.easeOutCubic,
      builder: (context, by, child) => Transform.scale(scale: by, alignment: const Alignment(0, -.3), child: child),
      child: photo,
    );
  }
}

/// Whose visit it is, and when, across the foot of the portrait.
class VisitCard extends StatelessWidget {
  const VisitCard({super.key});

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.fromLTRB(10, 10, 16, 10),
    decoration: BoxDecoration(color: _white, borderRadius: BorderRadius.circular(24), boxShadow: _lifted),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        const _Initials('EM', size: 40),
        const SizedBox(width: 10),
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(tr('Dr Esther Mbarga'), style: Words.name(_d.title).copyWith(fontSize: 14, height: 1.2)),
            Text(tr('NEXT VISIT'), style: Words.small(_d.next, weight: 700).copyWith(fontSize: 10, letterSpacing: .8)),
          ],
        ),
        const SizedBox(width: 14),
        Text('10:00', style: Words.heading(_d.title)),
      ],
    ),
  );
}

class _Initials extends StatelessWidget {
  const _Initials(this.letters, {required this.size});
  final String letters;
  final double size;

  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    alignment: Alignment.center,
    decoration: BoxDecoration(gradient: _d.mark, borderRadius: BorderRadius.circular(size * .35)),
    child: Text(letters, style: Words.small(_white, weight: 700).copyWith(fontSize: size * .32)),
  );
}

/* --------------------------------------------------------- the ways to be seen */

class _Way {
  const _Way(this.chip, this.icon, this.title, this.body);
  final String chip;
  final String icon;
  final String title;
  final String body;
}

List<_Way> get _ways => [
  _Way(tr('Specialist'), 'stethoscope', tr('Book a specialist'), tr('Pick a day and a free time, and it is yours.')),
  _Way(tr('Today'), 'users', tr('See a doctor today'), tr('Take a place in the queue and a window to arrive in.')),
  _Way(
    tr('Procedure'),
    'clipboard',
    tr('Have a procedure'),
    tr('The unit books it for you, and you confirm you can come.'),
  ),
];

/// The three ways to be seen. It plays through them until one is chosen.
class WaysCard extends StatefulWidget {
  const WaysCard({super.key, required this.width, required this.playing});
  final double width;

  /// Whether the page is the one being read.
  final bool playing;

  static const _reads = Duration(milliseconds: 4200);
  static TextScaler _scaler(BuildContext context) => MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.15);

  /// The card's size on a stage this wide: the two lines of words grow a little.
  static Size sizeIn(BuildContext context, double stage) =>
      Size(math.min(stage - 40, 420), 232 + _scaler(context).scale(40));

  @override
  State<WaysCard> createState() => _WaysCardState();
}

class _WaysCardState extends State<WaysCard> {
  int on = 0;
  bool chosen = false;
  Timer? tick;

  bool get _plays => widget.playing && !chosen && !reduceMotion(context);

  void _play() {
    tick?.cancel();
    if (_plays) tick = Timer.periodic(WaysCard._reads, (_) => setState(() => on = (on + 1) % _ways.length));
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _play();
  }

  @override
  void didUpdateWidget(WaysCard old) {
    super.didUpdateWidget(old);
    if (old.playing != widget.playing) _play();
  }

  @override
  void dispose() {
    tick?.cancel();
    super.dispose();
  }

  void choose(int way) {
    tick?.cancel();
    setState(() {
      chosen = true;
      on = way;
    });
  }

  @override
  Widget build(BuildContext context) => MediaQuery.withClampedTextScaling(
    maxScaleFactor: 1.15,
    child: Container(
      width: widget.width,
      height: WaysCard.sizeIn(context, 0).height,
      padding: const EdgeInsets.fromLTRB(18, 12, 18, 14),
      color: _white,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              for (final (i, way) in _ways.indexed) ...[
                if (i > 0) const SizedBox(width: 6),
                Expanded(child: _chip(i, way)),
              ],
            ],
          ),
          const SizedBox(height: 8),
          Expanded(
            child: Stack(fit: StackFit.expand, children: [for (final (i, way) in _ways.indexed) _page(i, way)]),
          ),
          const SizedBox(height: 10),
          _left(),
        ],
      ),
    ),
  );

  Widget _chip(int i, _Way way) => Semantics(
    selected: on == i,
    inMutuallyExclusiveGroup: true,
    child: Pressable(
      onTap: () => choose(i),
      radius: 14,
      ink: on == i ? _white : _d.title,
      semanticLabel: way.title,
      builder: (context, _) => SizedBox(
        height: 48,
        child: Center(
          child: AnimatedContainer(
            duration: AtriaMotion.spatialFastDuration,
            curve: AtriaMotion.spatialFast,
            height: 38,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: on == i ? _d.navy : _d.ground,
              borderRadius: BorderRadius.circular(on == i ? 12 : 19),
            ),
            child: Text(
              way.chip,
              maxLines: 1,
              style: Words.detail(on == i ? _white : _d.title, weight: 600).copyWith(fontSize: 13),
            ),
          ),
        ),
      ),
    ),
  );

  Widget _page(int i, _Way way) => ExcludeSemantics(
    excluding: i != on,
    child: AnimatedSlide(
      // Out to the side it came from, so the three stand in a row.
      offset: Offset((i - on).sign * .3, 0),
      duration: AtriaMotion.spatialDefaultDuration,
      curve: AtriaMotion.spatialDefault,
      child: AnimatedOpacity(
        opacity: i == on ? 1 : 0,
        duration: AtriaMotion.effectsDefaultDuration,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                AnimatedRotation(
                  turns: i == on ? 0 : -.12,
                  duration: AtriaMotion.spatialSlowDuration,
                  curve: AtriaMotion.spatialFast,
                  child: AnimatedContainer(
                    duration: AtriaMotion.spatialSlowDuration,
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      gradient: _d.mark,
                      borderRadius: BorderRadius.circular(i == on ? 15 : 22),
                    ),
                    child: Center(child: AtriaIcon(way.icon, size: 21, color: _white)),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(child: Text(way.title, style: Words.name(_d.title, weight: 700).copyWith(fontSize: 19))),
              ],
            ),
            const SizedBox(height: 8),
            Expanded(child: Text(way.body, maxLines: 2, style: Words.detail(_d.detail))),
            SizedBox(height: 62, child: ExcludeSemantics(child: _scene(i, i == on && widget.playing))),
          ],
        ),
      ),
    ),
  );

  /// How long until the next one, while it still plays.
  Widget _left() => ClipRRect(
    borderRadius: BorderRadius.circular(2),
    child: SizedBox(
      height: 4,
      child: ColoredBox(
        color: _plays ? _d.hair : _white,
        child: TweenAnimationBuilder<double>(
          key: ValueKey('$on $_plays'),
          tween: Tween(begin: 0, end: _plays ? 1 : 0),
          duration: WaysCard._reads,
          builder: (context, t, _) => FractionallySizedBox(
            alignment: Alignment.centerLeft,
            widthFactor: t,
            child: ColoredBox(color: _d.next),
          ),
        ),
      ),
    ),
  );

  Widget _scene(int way, bool on) => switch (way) {
    0 => _After(
      on: on,
      builder: (context, done) => Row(
        children: [
          for (final (i, time) in const ['09:30', '10:15', '11:00', '14:00'].indexed) ...[
            if (i > 0) const SizedBox(width: 6),
            Expanded(child: _Slot(time, on: done && i == 1, height: 46)),
          ],
        ],
      ),
    ),
    1 => Container(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      decoration: BoxDecoration(color: _d.navy, borderRadius: BorderRadius.circular(20)),
      child: Row(
        children: [
          // The queue moves on while it is read.
          TweenAnimationBuilder<double>(
            tween: Tween(end: on ? 14 : 19),
            duration: Duration(milliseconds: on ? 1600 : 0),
            curve: Curves.easeOut,
            builder: (context, place, _) => SizedBox(width: 78, child: _fact(tr('YOUR PLACE'), '${place.round()}', 24)),
          ),
          Container(
            width: 1,
            height: 38,
            margin: const EdgeInsets.symmetric(horizontal: 14),
            color: const Color(0x40FFFFFF),
          ),
          Expanded(child: _fact(tr('ARRIVE BETWEEN'), tr('10:40 and 11:10'), 16)),
        ],
      ),
    ),
    _ => _After(
      on: on,
      wait: const Duration(milliseconds: 1000),
      builder: (context, done) => AnimatedContainer(
        duration: AtriaMotion.effectsSlowDuration,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(color: done ? _d.goodSoft : _d.waitSoft, borderRadius: BorderRadius.circular(20)),
        child: Row(
          children: [
            AnimatedContainer(
              duration: AtriaMotion.spatialDefaultDuration,
              curve: AtriaMotion.spatialFast,
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                color: done ? _d.goodMark : _d.waitMark,
                borderRadius: BorderRadius.circular(done ? 17 : 11),
              ),
              child: Center(child: AtriaIcon(done ? 'checkMark' : 'calendar', size: 17, color: _white)),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(tr('Thursday, 08:30'), maxLines: 1, style: Words.body(_d.title, weight: 700)),
                  Text(
                    done ? tr('You said you will be there') : tr('Confirm the time'),
                    maxLines: 1,
                    style: Words.small(done ? _d.good : _d.wait),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    ),
  };

  Widget _fact(String label, String value, double size) => Column(
    mainAxisAlignment: MainAxisAlignment.center,
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(label, maxLines: 1, style: Words.small(_pale, weight: 700).copyWith(fontSize: 10, letterSpacing: .7)),
      Text(value, maxLines: 1, style: Words.name(_white, weight: 700).copyWith(fontSize: size, height: 1.2)),
    ],
  );
}

class _Slot extends StatelessWidget {
  const _Slot(this.time, {required this.on, this.height = 38});
  final String time;
  final bool on;
  final double height;

  @override
  Widget build(BuildContext context) => Center(
    child: AnimatedContainer(
      duration: AtriaMotion.spatialDefaultDuration,
      curve: AtriaMotion.spatialFast,
      height: height,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: on ? _d.next : _d.soft,
        borderRadius: BorderRadius.circular(on ? height / 2 : height * .32),
      ),
      child: Text(time, style: Words.small(on ? _white : _d.onSoft, weight: 700).copyWith(fontSize: 13)),
    ),
  );
}

/* --------------------------------------------------------------- the phone */

/// The phone that plays the steps: its frame, and the screen inside it.
class PhoneBody extends StatelessWidget {
  const PhoneBody({super.key, required this.step});

  /// 0 to 2, and between two of them while the page is being swiped.
  final double step;

  static const size = Size(288, 590);
  static const corner = 48.0;

  bool _is(int page) => step.round() == page;

  @override
  Widget build(BuildContext context) => MediaQuery.withNoTextScaling(
    child: Container(
      width: size.width,
      height: size.height,
      padding: const EdgeInsets.all(10),
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF1D2A48), Color(0xFF0A1330)],
        ),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(corner - 10),
        child: DecoratedBox(
          decoration: const BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [Color(0xFFDFEAFD), Color(0xFFF6F8FD)],
            ),
          ),
          child: Stack(
            fit: StackFit.expand,
            children: [
              // The lock screen comes up over the glass from its foot.
              FractionalTranslation(translation: Offset(0, 1 - (step - 1).clamp(0.0, 1.0)), child: const _LockGround()),
              for (final (i, screen) in [_FindPage(on: _is(0)), _BookPage(on: _is(1)), _LockPage(on: _is(2))].indexed)
                if ((i - step).abs() < 1)
                  Opacity(
                    opacity: (1 - (i - step).abs() * 1.7).clamp(0.0, 1.0),
                    child: Transform.translate(
                      offset: Offset(0, (i - step) * (i > step ? 90 : 50)),
                      child: Transform.scale(
                        scale: 1 - (i - step).abs() * .08,
                        child: Padding(padding: const EdgeInsets.fromLTRB(16, 52, 16, 16), child: screen),
                      ),
                    ),
                  ),
              Align(
                alignment: Alignment.topCenter,
                child: Container(
                  width: 80,
                  height: 22,
                  margin: const EdgeInsets.only(top: 12),
                  decoration: BoxDecoration(color: const Color(0xFF05091A), borderRadius: BorderRadius.circular(12)),
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

Widget _paper({required Widget child, EdgeInsets padding = const EdgeInsets.all(10), double radius = 18}) => Container(
  padding: padding,
  decoration: BoxDecoration(
    color: _white,
    borderRadius: BorderRadius.circular(radius),
    boxShadow: const [BoxShadow(offset: Offset(0, 2), blurRadius: 8, color: Color(0x0F102A5E))],
  ),
  child: child,
);

/// The search types itself, and the list keeps only what matches.
class _FindPage extends StatelessWidget {
  const _FindPage({required this.on});
  final bool on;

  static String get _word => tr('Paediatrics');
  static List<(String, String, String)> get _doctors => [
    ('EM', tr('Dr Esther Mbarga'), tr('Paediatrics')),
    ('JN', tr('Dr Jean-Paul Nkoulou'), tr('Cardiology')),
    ('AB', tr('Dr Aicha Bello'), tr('Dermatology')),
    ('DT', tr('Dr Divine Tanyi'), tr('Paediatrics')),
    ('ST', tr('Dr Samuel Tchoupo'), tr('Gynaecology')),
  ];

  @override
  Widget build(BuildContext context) => _After(
    on: on,
    wait: const Duration(milliseconds: 500),
    builder: (context, typing) => TweenAnimationBuilder<double>(
      tween: Tween(end: typing ? 1.0 : 0.0),
      duration: Duration(milliseconds: typing ? 900 : 0),
      builder: (context, t, _) => _list(_word.substring(0, (_word.length * t).round()), typing: typing && t < 1),
    ),
  );

  Widget _list(String word, {required bool typing}) {
    final found = word == _word;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _paper(
          radius: 22,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(
            children: [
              AtriaIcon('search', size: 16, color: _d.nextInk),
              const SizedBox(width: 9),
              Text(
                word.isEmpty ? tr('Search') : word,
                style: Words.detail(word.isEmpty ? _d.edge : _d.title, weight: 600),
              ),
              if (typing) Container(width: 2, height: 16, margin: const EdgeInsets.only(left: 2), color: _d.next),
            ],
          ),
        ),
        const SizedBox(height: 10),
        Row(
          children: [
            for (final (i, chip) in [tr('All units'), 'English', tr('French')].indexed)
              Container(
                margin: const EdgeInsets.only(right: 6),
                padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                decoration: BoxDecoration(
                  color: i == 0 ? _d.navy : _white,
                  borderRadius: BorderRadius.circular(i == 0 ? 9 : 14),
                ),
                child: Text(chip, style: Words.small(i == 0 ? _white : _d.title)),
              ),
          ],
        ),
        const SizedBox(height: 12),
        for (final (letters, name, unit) in _doctors)
          _Leaving(
            gone: found && unit != _word,
            child: Padding(
              padding: const EdgeInsets.only(bottom: 9),
              child: _paper(
                child: Row(
                  children: [
                    _Initials(letters, size: 38),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            name,
                            maxLines: 1,
                            softWrap: false,
                            overflow: TextOverflow.fade,
                            style: Words.small(_d.title, weight: 700).copyWith(fontSize: 13),
                          ),
                          Text(unit, style: Words.small(_d.detail, weight: 500)),
                        ],
                      ),
                    ),
                    if (letters == 'EM')
                      AnimatedScale(
                        scale: found ? 1 : 0,
                        duration: AtriaMotion.spatialDefaultDuration,
                        curve: AtriaMotion.spatialFast,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                          decoration: BoxDecoration(color: _d.goodSoft, borderRadius: BorderRadius.circular(10)),
                          child: Text(tr('Today'), style: Words.small(_d.good, weight: 700).copyWith(fontSize: 11)),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
      ],
    );
  }
}

/// Goes out to the side as it folds away, and the rest close up over it.
class _Leaving extends StatelessWidget {
  const _Leaving({required this.gone, required this.child});
  final bool gone;
  final Widget child;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(end: gone ? 0 : 1),
    duration: AtriaMotion.spatialSlowDuration,
    curve: Curves.easeInOutCubicEmphasized,
    builder: (context, by, child) => Align(
      alignment: Alignment.topCenter,
      heightFactor: by,
      child: Opacity(
        opacity: math.max(0, by * 2 - 1),
        child: Transform.translate(offset: Offset((by - 1) * 120, 0), child: child),
      ),
    ),
    child: child,
  );
}

/// A finger comes up, picks a time, and the button takes it.
class _BookPage extends StatelessWidget {
  const _BookPage({required this.on});
  final bool on;

  @override
  Widget build(BuildContext context) => _After(
    on: on,
    wait: const Duration(milliseconds: 1050),
    builder: (context, done) => Stack(
      children: [
        _page(done),
        _After(
          on: on,
          wait: const Duration(milliseconds: 300),
          builder: (context, coming) => AnimatedPositioned(
            // Over the middle time of the first row.
            left: 0,
            right: 0,
            top: coming ? 99 : 280,
            duration: AtriaMotion.spatialSlowDuration,
            curve: AtriaMotion.spatialSlow,
            child: AnimatedOpacity(
              opacity: coming && !done ? 1 : 0,
              duration: AtriaMotion.effectsSlowDuration,
              child: AnimatedScale(
                scale: done ? 2.2 : 1,
                duration: AtriaMotion.spatialDefaultDuration,
                child: Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: _d.next.withValues(alpha: .28),
                    border: Border.all(color: _d.next.withValues(alpha: .6), width: 2),
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    ),
  );

  Widget _page(bool done) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Text(tr('Dr Esther Mbarga'), style: Words.name(_d.title, weight: 700)),
      const SizedBox(height: 12),
      Row(
        children: [
          for (final (i, day) in [tr('Mon'), tr('Tue'), tr('Wed'), tr('Thu'), tr('Fri')].indexed) ...[
            if (i > 0) const SizedBox(width: 5),
            Expanded(
              child: Container(
                padding: const EdgeInsets.symmetric(vertical: 8),
                decoration: BoxDecoration(
                  color: i == 2 ? _d.navy : _white,
                  borderRadius: BorderRadius.circular(i == 2 ? 20 : 14),
                ),
                child: Column(
                  children: [
                    Text(day, style: Words.small(i == 2 ? _pale : _d.detail).copyWith(fontSize: 11)),
                    Text('${7 + i}', style: Words.body(i == 2 ? _white : _d.title, weight: 700)),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
      const SizedBox(height: 12),
      for (final row in const [
        ['09:30', '10:00', '10:15'],
        ['11:30', '14:00', '15:10'],
      ])
        Padding(
          padding: const EdgeInsets.only(bottom: 7),
          child: Row(
            children: [
              for (final (i, time) in row.indexed) ...[
                if (i > 0) const SizedBox(width: 7),
                Expanded(child: _Slot(time, on: done && time == '10:00')),
              ],
            ],
          ),
        ),
      const SizedBox(height: 7),
      AnimatedContainer(
        duration: AtriaMotion.effectsSlowDuration,
        height: 46,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: done ? _d.next : _d.off, borderRadius: BorderRadius.circular(23)),
        child: Text(done ? tr('Book Wednesday, 10:00') : tr('Pick a time'), style: Words.detail(_white, weight: 700)),
      ),
      const SizedBox(height: 14),
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        decoration: BoxDecoration(color: _d.navy, borderRadius: BorderRadius.circular(20)),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(tr("Today's queue"), style: Words.small(_pale)),
                  Text(tr('Arrive 10:40'), style: Words.name(_white)),
                ],
              ),
            ),
            Text('14', style: Words.title(_white)),
          ],
        ),
      ),
    ],
  );
}

class _LockGround extends StatelessWidget {
  const _LockGround();

  @override
  Widget build(BuildContext context) => const DecoratedBox(
    decoration: BoxDecoration(
      gradient: LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [Color(0xFF123A8C), Color(0xFF2461DB), Color(0xFF9DBFFA)],
        stops: [0, .55, 1],
      ),
    ),
  );
}

/// The text drops in, and then the email behind it.
class _LockPage extends StatelessWidget {
  const _LockPage({required this.on});
  final bool on;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Text('09:58', textAlign: TextAlign.center, style: Words.title(_white).copyWith(fontSize: 58, height: 1.1)),
      Text(tr('Tuesday'), textAlign: TextAlign.center, style: Words.detail(_white, weight: 600)),
      const SizedBox(height: 20),
      for (final (i, (icon, app, line, more)) in [
        ('phone', tr('SMS, now'), tr('Reminder: Dr Esther Mbarga'), tr('Tomorrow, 10:00, Paediatrics Unit')),
        ('mail', tr('Email, now'), tr('Your visit tomorrow'), tr('Move or cancel in Atria')),
      ].indexed)
        Padding(
          padding: const EdgeInsets.only(bottom: 9),
          child: _After(
            on: on,
            wait: Duration(milliseconds: 350 + 650 * i),
            builder: (context, done) => AnimatedSlide(
              offset: Offset(0, done ? 0 : -.7),
              duration: AtriaMotion.spatialSlowDuration,
              curve: AtriaMotion.spatialFast,
              child: AnimatedScale(
                scale: done ? 1 : .8,
                duration: AtriaMotion.spatialSlowDuration,
                curve: AtriaMotion.spatialFast,
                child: AnimatedOpacity(
                  opacity: done ? 1 : 0,
                  duration: AtriaMotion.effectsSlowDuration,
                  child: _notice(icon, app, line, more),
                ),
              ),
            ),
          ),
        ),
    ],
  );

  Widget _notice(String icon, String app, String line, String more) => _paper(
    radius: 20,
    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            AtriaIcon(icon, size: 13, color: _d.nextInk),
            const SizedBox(width: 6),
            Text(app, style: Words.small(_d.detail)),
          ],
        ),
        const SizedBox(height: 3),
        Text(line, maxLines: 1, style: Words.small(_d.title, weight: 700).copyWith(fontSize: 13.5)),
        Text(more, maxLines: 1, style: Words.small(_d.detail, weight: 500)),
      ],
    ),
  );
}

/* --------------------------------------------------------- who sees what */

/// The lock, which drops into its shape when it is reached.
class LockBody extends StatelessWidget {
  const LockBody({super.key, required this.size});
  final double size;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(gradient: _d.mark),
    child: Center(
      child: PopIn(
        delay: 200,
        from: Offset(0, -size * .22),
        child: AtriaIcon('lock', size: size * .34, color: _white),
      ),
    ),
  );
}

/// What the lock keeps, in a few words.
class NoteChip extends StatelessWidget {
  const NoteChip({super.key, required this.icon, required this.text});
  final String icon;
  final String text;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.fromLTRB(12, 10, 16, 10),
    decoration: BoxDecoration(color: _white, borderRadius: BorderRadius.circular(20), boxShadow: _lifted),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        AtriaIcon(icon, size: 16, color: _d.nextInk),
        const SizedBox(width: 8),
        Text(text, style: Words.small(_d.title, weight: 700).copyWith(fontSize: 13)),
      ],
    ),
  );
}
