import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../config.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import '../ui/care.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/motion.dart';
import 'onboarding_stage.dart';
import 'look_sheet.dart';

/// The web's landing page as a tour to swipe through (web/src/pages/Landing.tsx
/// and LandingMore.tsx): one section to a page, in its own words and on its own
/// ground. The hero, the ways to be seen, the phone that plays the steps, and
/// who sees what.
///
/// It is not a set of slides. One shape carries it (onboarding_stage.dart) and
/// becomes the picture of each page under the finger, each ground opens out
/// from it over the last, and only the words come from the side.
class OnboardingScreen extends StatefulWidget {
  const OnboardingScreen({super.key, this.onSeen});

  /// Called once the person leaves for sign-up or sign-in, so the app opens
  /// on sign-in from then on.
  final VoidCallback? onSeen;

  @override
  State<OnboardingScreen> createState() => _OnboardingScreenState();
}

/// What a page stands on, as the section of the landing page it comes from.
enum _Ground { blue, photo, day, navy }

class _Tour {
  const _Tour(this.ground, this.eyebrow, this.title, this.body);
  final _Ground ground;
  final String eyebrow;
  final String title;
  final String body;

  bool get dark => ground != _Ground.day;
}

List<_Tour> get _tour => [
  _Tour(
    _Ground.blue,
    AtriaConfig.hospital,
    tr('Care that keeps time with you.'),
    tr("Find a clinician, join today's queue or book ahead."),
  ),
  _Tour(
    _Ground.photo,
    tr('What Atria is'),
    tr('Three ways to be seen.'),
    tr('One calendar for every unit, so the time you see is the time you get.'),
  ),
  _Tour(
    _Ground.day,
    tr('How it works, step 1 of 3'),
    tr('Find care.'),
    tr('Search a name, a specialty or a unit, and see who has an opening today.'),
  ),
  _Tour(
    _Ground.day,
    tr('How it works, step 2 of 3'),
    tr('Book, or join the queue.'),
    tr("Pick a time, or take a place in today's queue."),
  ),
  _Tour(
    _Ground.day,
    tr('How it works, step 3 of 3'),
    tr('Be reminded.'),
    tr('A text reaches you before the visit. Move or cancel here if your plans change.'),
  ),
  _Tour(
    _Ground.navy,
    tr('Your data'),
    tr('Who sees what, in plain words.'),
    tr('Only you and your clinician read what you write before a visit. Your account is yours to delete.'),
  ),
];

const _white = Color(0xFFFFFFFF);

class _OnboardingScreenState extends State<OnboardingScreen> with SingleTickerProviderStateMixin {
  final pages = PageController();
  int at = 0;

  /// Seconds since it opened, for everything here that is never quite still.
  /// It stands still for someone who asked for less motion.
  final time = ValueNotifier(0.0);
  late final Ticker clock = createTicker((passed) => time.value = passed.inMicroseconds / 1e6);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (reduceMotion(context)) {
      clock.stop();
    } else if (!clock.isActive) {
      clock.start();
    }
  }

  @override
  void dispose() {
    clock.dispose();
    time.dispose();
    pages.dispose();
    super.dispose();
  }

  void leave(String to) {
    widget.onSeen?.call();
    context.go(to);
  }

  void go(int to) {
    if (to < 0 || to >= _tour.length) return;
    if (reduceMotion(context)) {
      pages.jumpToPage(to);
    } else {
      pages.animateToPage(to, duration: const Duration(milliseconds: 760), curve: Curves.easeInOutCubicEmphasized);
    }
  }

  /// The words' own height at this width and text size, the same on every page
  /// so that nothing jumps between them.
  double _wordsHeight(BuildContext context, double width, double size) {
    final scale = MediaQuery.textScalerOf(context);
    var tallest = 0.0;
    for (final page in _tour) {
      var height = 0.0;
      for (final (text, style) in [
        (page.eyebrow.toUpperCase(), _eyebrow(_white)),
        (page.title, _title(_white, size)),
        (page.body, _body(_white)),
      ]) {
        final painter = TextPainter(
          text: TextSpan(text: text, style: style),
          textDirection: TextDirection.ltr,
          textScaler: text == page.title ? _calm(context) : scale,
        )..layout(maxWidth: text == page.title ? width : width - 26);
        height += painter.height;
        painter.dispose();
      }
      tallest = math.max(tallest, height + _gaps);
    }
    // The headline is set word by word, which can break a line sooner.
    return tallest + 4;
  }

  /// The narrowest a headline can be on as few lines, so that no word is left
  /// alone on the last one.
  double _even(BuildContext context, String text, double width, double size) {
    final painter = TextPainter(
      text: TextSpan(text: text, style: _title(_white, size)),
      textDirection: TextDirection.ltr,
      textScaler: _calm(context),
    )..layout(maxWidth: width);
    final height = painter.height;
    var (low, high) = (width / 2, width);
    while (high - low > 2) {
      final middle = (low + high) / 2;
      painter.layout(maxWidth: middle);
      painter.height > height ? low = middle : high = middle;
    }
    painter.dispose();
    return math.min(width, high + 8);
  }

  /// A headline is large as it is: it grows with the reader's text size, but less.
  static TextScaler _calm(BuildContext context) => MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.2);

  static const _gaps = 10.0 + 10.0;
  static TextStyle _eyebrow(Color color) => Words.small(color, weight: 700).copyWith(letterSpacing: 1.2);
  static TextStyle _title(Color color, double size) =>
      Words.title(color).copyWith(fontSize: size, height: 1.04, letterSpacing: -.03 * size);
  static TextStyle _body(Color color) => Words.body(color).copyWith(fontSize: 16, height: 1.5);

  @override
  Widget build(BuildContext context) {
    final page = _tour[at];
    final last = at == _tour.length - 1;
    return PopScope(
      canPop: at == 0,
      onPopInvokedWithResult: (popped, _) {
        if (!popped) go(at - 1);
      },
      child: AnnotatedRegion<SystemUiOverlayStyle>(
        value: page.dark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark,
        child: Scaffold(
          backgroundColor: page.dark ? const Color(0xFF071A4A) : Look.day.ground,
          body: LayoutBuilder(builder: (context, box) => _layout(context, box.biggest, last)),
        ),
      ),
    );
  }

  Widget _layout(BuildContext context, Size size, bool last) {
    final safe = MediaQuery.paddingOf(context);
    // On its side, and on a wide tablet, the words stand beside the scene.
    final beside = size.width > size.height && size.width >= 640 || size.width >= 960;
    final side = size.width >= 768 ? 48.0 : 20.0;
    final column = beside ? math.min(460.0, size.width * .46 - side) : math.min(size.width - side * 2, 560.0);
    final left = beside ? side : (size.width - column) / 2;
    final headline = beside && size.height < 560
        ? 32.0
        : switch (size.width) {
            < 360 => 36.0,
            < 600 => size.height < 700 ? 36.0 : 42.0,
            _ => 52.0,
          };
    final words = _wordsHeight(context, column, headline);
    final top = safe.top + 76;
    final dockTop = size.height - safe.bottom - 16 - _Dock.height(context);
    // What does not fit is scrolled, and the scene gives way first.
    final room = dockTop - 20 - top;
    final wordsBox = math.min(words, room);
    final wordsTop = beside ? top + (room - wordsBox) / 2 : dockTop - 20 - wordsBox;
    final stage = beside
        ? Rect.fromLTRB(left + column + 40, safe.top + 24, size.width - side, size.height - safe.bottom - 24)
        : Rect.fromLTRB(0, top, size.width, wordsTop - 16);
    final hasStage = stage.height >= 130;

    return AnimatedBuilder(
      animation: pages,
      builder: (context, dock) {
        final place = pages.hasClients && pages.position.hasContentDimensions ? pages.page ?? 0 : 0.0;
        final under = place.floor().clamp(0, _tour.length - 1);
        final over = place.ceil().clamp(0, _tour.length - 1);
        final t = (place - under).clamp(0.0, 1.0);
        double deep(int page) => _tour[page].dark ? 1 : 0;
        final dark = deep(under) + (deep(over) - deep(under)) * t;
        final heart = hasStage ? TourStage.heart(context, stage, place) : Offset(size.width / 2, top + 40);

        return Stack(
          fit: StackFit.expand,
          clipBehavior: Clip.hardEdge,
          children: [
            _GroundOf(_tour[under].ground, drift: under - place),
            if (t > 0 && _tour[over].ground != _tour[under].ground)
              ClipPath(
                clipper: Opening(heart, t),
                child: _GroundOf(_tour[over].ground, drift: over - place),
              ),
            RepaintBoundary(child: CustomPaint(painter: LightPainter(time, place, dark))),
            Positioned(
              // Beside the words, never through them.
              left: beside ? stage.left - 30 : 0,
              right: 0,
              top: 0,
              bottom: 0,
              child: RepaintBoundary(child: CustomPaint(painter: PulsePainter(time, place, heart.dy, dark))),
            ),
            PageView.builder(
              controller: pages,
              onPageChanged: (to) {
                HapticFeedback.selectionClick();
                setState(() => at = to);
              },
              itemCount: _tour.length,
              itemBuilder: (context, i) {
                final tour = _tour[i];
                final ink = tour.dark ? _white : Look.day.title;
                // Gone before the next page's ground is under them.
                return Opacity(
                  opacity: (1 - (i - place).abs() * 2.3).clamp(0.0, 1.0),
                  child: Stack(
                    children: [
                      Positioned(
                        left: left,
                        top: wordsTop,
                        width: column,
                        height: wordsBox,
                        child: SingleChildScrollView(
                          reverse: !beside,
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Container(width: 18, height: 2, color: ink.withValues(alpha: .7)),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      tour.eyebrow.toUpperCase(),
                                      semanticsLabel: tour.eyebrow,
                                      style: _eyebrow(tour.dark ? const Color(0xFFC9DBFF) : Look.day.nextInk),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 10),
                              Semantics(
                                header: true,
                                child: SizedBox(
                                  width: _even(context, tour.title, column, headline),
                                  child: MediaQuery.withClampedTextScaling(
                                    maxScaleFactor: 1.2,
                                    // Word by word, and only once the page is reached.
                                    child: i == at
                                        ? WordRise(tour.title, style: _title(ink, headline))
                                        : Text(tour.title, style: _title(ink.withValues(alpha: 0), headline)),
                                  ),
                                ),
                              ),
                              const SizedBox(height: 10),
                              Text(tour.body, style: _body(tour.dark ? const Color(0xD9FFFFFF) : Look.day.detail)),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                );
              },
            ),
            if (hasStage) TourStage(stage: stage, place: place, at: at, time: time, pages: pages),
            Positioned(
              left: side,
              right: beside ? null : side,
              top: safe.top + 14,
              width: beside ? column : null,
              child: _Bar(
                // The next ground gets to the bar well before the page has turned.
                dark: _tour[t > .27 ? over : under].dark,
                at: place,
                count: _tour.length,
                onSkip: last ? null : () => go(_tour.length - 1),
              ),
            ),
            Positioned(left: left, width: column, top: dockTop, child: dock!),
          ],
        );
      },
      child: _Dock(
        dark: _tour[at].dark,
        last: last,
        onNext: () => last ? leave('/create-account') : go(at + 1),
        onHave: () => leave('/sign-in'),
      ),
    );
  }
}

/// How far the tour has come, the mark, and the way past it.
class _Bar extends StatelessWidget {
  const _Bar({required this.dark, required this.at, required this.count, this.onSkip});
  final bool dark;
  final double at;
  final int count;
  final VoidCallback? onSkip;

  @override
  Widget build(BuildContext context) {
    final ink = dark ? _white : Look.day.title;
    return Column(
      children: [
        Semantics(
          label: tr('Page {0} of {1}', [at.round() + 1, count]),
          child: Row(
            children: [
              for (var i = 0; i < count; i++) ...[
                if (i > 0) const SizedBox(width: 5),
                Expanded(
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(2),
                    child: SizedBox(
                      height: 4,
                      child: Stack(
                        fit: StackFit.expand,
                        children: [
                          ColoredBox(color: ink.withValues(alpha: .22)),
                          FractionallySizedBox(
                            alignment: Alignment.centerLeft,
                            widthFactor: (at - i + 1).clamp(0.0, 1.0),
                            child: ColoredBox(color: dark ? _white : Look.day.next),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            Container(
              width: 36,
              height: 36,
              decoration: BoxDecoration(gradient: Look.day.mark, borderRadius: BorderRadius.circular(12)),
              child: const Center(child: AtriaIcon('pulse', size: 20, color: _white)),
            ),
            const SizedBox(width: 11),
            Expanded(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: Text('ATRIA', semanticsLabel: tr('Atria'), style: Words.name(ink).copyWith(letterSpacing: .8)),
              ),
            ),
            const SizedBox(width: 8),
            LookButton(color: ink),
            AnimatedOpacity(
              opacity: onSkip == null ? 0 : 1,
              duration: AtriaMotion.effectsDefaultDuration,
              child: IgnorePointer(
                ignoring: onSkip == null,
                child: ExcludeSemantics(
                  excluding: onSkip == null,
                  child: Pressable(
                    onTap: onSkip,
                    radius: 24,
                    ink: ink,
                    semanticLabel: tr('Skip the tour'),
                    builder: (context, _) => Container(
                      constraints: const BoxConstraints(minHeight: 48, minWidth: 64),
                      alignment: Alignment.centerRight,
                      child: Text(tr('Skip'), style: Words.body(ink, weight: 700)),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

/// The two ways on, always under the thumb.
class _Dock extends StatelessWidget {
  const _Dock({required this.dark, required this.last, required this.onNext, required this.onHave});
  final bool dark;
  final bool last;
  final VoidCallback onNext;
  final VoidCallback onHave;

  /// Two buttons and the space between them, at the reader's text size.
  static double height(BuildContext context) => 2 * math.max(48, MediaQuery.textScalerOf(context).scale(21) + 16) + 6;

  @override
  Widget build(BuildContext context) {
    final ink = dark ? _white : Look.day.onSoft;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        CarePill(
          last ? tr('Create an account') : tr('Next'),
          kind: dark ? PillKind.onStatement : PillKind.main,
          onTap: onNext,
        ),
        const SizedBox(height: 6),
        Pressable(
          onTap: onHave,
          radius: 24,
          ink: ink,
          semanticLabel: tr('I already have an account'),
          builder: (context, _) => Container(
            constraints: const BoxConstraints(minHeight: 48),
            alignment: Alignment.center,
            child: Text(tr('I already have an account'), style: Words.body(ink, weight: 700)),
          ),
        ),
      ],
    );
  }
}

/// A page's own ground, edge to edge.
class _GroundOf extends StatelessWidget {
  const _GroundOf(this.ground, {required this.drift});
  final _Ground ground;

  /// How far the page is from the middle, in widths: a photograph lags behind.
  final double drift;

  @override
  Widget build(BuildContext context) => switch (ground) {
    _Ground.blue => const DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment(-.14, -1),
          end: Alignment(.14, 1),
          colors: [Color(0xFF0F3485), Color(0xFF1F50C4), Color(0xFF2F69E2)],
          stops: [0, .48, 1],
        ),
      ),
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: RadialGradient(
            center: Alignment(1.1, -.9),
            radius: .9,
            colors: [Color(0x40FFFFFF), Color(0x00FFFFFF)],
          ),
        ),
      ),
    ),
    _Ground.photo => ClipRect(
      child: Stack(
        fit: StackFit.expand,
        children: [
          Transform.translate(
            offset: Offset(-drift * 90, 0),
            child: Transform.scale(
              scale: 1.24,
              child: Image.asset(
                'assets/photos/doctor-phone.webp',
                fit: BoxFit.cover,
                alignment: const Alignment(0, .1),
                excludeFromSemantics: true,
              ),
            ),
          ),
          const DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [Color(0xD9081A4A), Color(0x8C081A4A), Color(0xF2081A4A), Color(0xFF081A4A)],
                stops: [0, .3, .62, 1],
              ),
            ),
          ),
        ],
      ),
    ),
    _Ground.day => DecoratedBox(decoration: BoxDecoration(gradient: Look.day.page)),
    _Ground.navy => const DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF11307E), Color(0xFF071A4A)],
          stops: [0, .6],
        ),
      ),
    ),
  };
}
