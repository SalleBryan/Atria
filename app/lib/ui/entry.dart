import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../theme/look.dart';
import '../theme/tokens.dart';
import 'care.dart';
import 'care_page.dart';
import 'expressive.dart';
import 'icons.dart';
import 'layout.dart';
import 'loading.dart';
import 'widgets.dart' show PageBackground, Rise;

/// The frame of every page on the way in: signing in, creating an account and
/// the steps around them, for patients and for staff. Staff have their own
/// photograph and line, so nobody takes one door for the other.
///
/// A phone leaves the photograph out and keeps what there is to do at the foot
/// of the screen, under the thumb. A tablet shows it above, or beside the form
/// when it is held on its side.
class EntryPage extends StatelessWidget {
  const EntryPage({
    super.key,
    required this.title,
    required this.children,
    required this.dock,
    this.staff = false,
    this.lede,
    this.link,
    this.onLink,
    this.step,
    this.help,
  });
  final bool staff;
  final String title;
  final Widget? lede;

  /// The one other place to go, in the bar.
  final String? link;
  final VoidCallback? onLink;
  final ({int at, int of, VoidCallback? back})? step;
  final List<Widget> children;

  /// What there is to do, at the foot of the screen.
  final List<Widget> dock;
  final String? help;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Scaffold(
      body: PageBackground(
        child: SafeArea(
          child: !context.isTablet
              ? _side(context, look)
              : LayoutBuilder(
                  builder: (context, box) => box.maxWidth > box.maxHeight
                      ? Row(
                          children: [
                            Expanded(
                              child: Padding(
                                padding: const EdgeInsets.fromLTRB(20, 20, 0, 20),
                                child: _Photo(staff: staff),
                              ),
                            ),
                            Expanded(child: _side(context, look)),
                          ],
                        )
                      : Column(
                          children: [
                            Padding(
                              padding: const EdgeInsets.fromLTRB(20, 20, 20, 0),
                              child: SizedBox(
                                height: (box.maxHeight * .32).clamp(200, 440),
                                child: _Photo(staff: staff),
                              ),
                            ),
                            Expanded(child: _side(context, look)),
                          ],
                        ),
                ),
        ),
      ),
    );
  }

  Widget _side(BuildContext context, Look look) => Center(
    child: ConstrainedBox(
      constraints: BoxConstraints(maxWidth: context.isTablet ? 520 : 480),
      child: Column(
        children: [
          Padding(padding: const EdgeInsets.fromLTRB(20, 10, 12, 0), child: _bar(look)),
          Expanded(
            child: LayoutBuilder(
              builder: (context, box) => AutofillGroup(
                child: SingleChildScrollView(
                  key: ValueKey(step?.at),
                  padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
                  child: ConstrainedBox(
                    constraints: BoxConstraints(minHeight: math.max(0, box.maxHeight - 30)),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      mainAxisAlignment: context.isTablet ? MainAxisAlignment.center : MainAxisAlignment.spaceBetween,
                      children: [
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (step case final step?) ...[_Steps(at: step.at, of: step.of, back: step.back)],
                            Rise(
                              child: Semantics(
                                header: true,
                                child: Text(title, style: Words.title(look.title).copyWith(fontSize: 32, height: 1.12)),
                              ),
                            ),
                            if (lede != null) ...[
                              const SizedBox(height: 8),
                              Rise(
                                index: 1,
                                child: DefaultTextStyle.merge(style: Words.body(look.detail), child: lede!),
                              ),
                            ],
                            const SizedBox(height: 22),
                            Rise(
                              index: 2,
                              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
                            ),
                          ],
                        ),
                        Padding(
                          padding: const EdgeInsets.only(top: 24),
                          child: Rise(
                            index: 3,
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                ...dock,
                                if (help != null) ...[
                                  const SizedBox(height: 14),
                                  Text(help!, textAlign: TextAlign.center, style: Words.detail(look.detail)),
                                ],
                              ],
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
        ],
      ),
    ),
  );

  Widget _bar(Look look) => ConstrainedBox(
    constraints: const BoxConstraints(minHeight: 52),
    child: Row(
      children: [
        Container(
          width: 40,
          height: 40,
          decoration: BoxDecoration(gradient: look.mark, borderRadius: BorderRadius.circular(14)),
          child: Center(child: AtriaIcon('pulse', size: 22, color: look.onNext)),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('ATRIA', semanticsLabel: 'Atria', style: Words.name(look.title).copyWith(letterSpacing: .8)),
              if (staff) Text('Staff console', style: Words.small(look.detail)),
            ],
          ),
        ),
        if (link != null) CareLink(link!, onTap: onLink),
      ],
    ),
  );
}

/// The photograph, and the line on it.
class _Photo extends StatelessWidget {
  const _Photo({required this.staff});
  final bool staff;

  @override
  Widget build(BuildContext context) => ClipRRect(
    borderRadius: BorderRadius.circular(40),
    child: Stack(
      fit: StackFit.expand,
      children: [
        Image.asset(
          staff ? 'assets/photos/doctor-coat.webp' : 'assets/photos/doctor-phone.webp',
          fit: BoxFit.cover,
          alignment: Alignment(0, staff ? -.6 : -.2),
          excludeFromSemantics: true,
        ),
        const DecoratedBox(
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [Color(0x1F081A4A), Color(0x4D081A4A), Color(0xE6081A4A)],
              stops: [0, .4, 1],
            ),
          ),
        ),
        Align(
          alignment: Alignment.bottomLeft,
          child: Padding(
            padding: const EdgeInsets.all(28),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  staff ? 'The whole day, on one screen.' : 'Care that keeps time with you.',
                  style: Words.title(onStatement).copyWith(fontSize: 32, height: 1.12),
                ),
                const SizedBox(height: 6),
                Text(
                  staff
                      ? 'Bookings, the queue and reminders, as they happen.'
                      : 'One account on your phone, tablet and laptop.',
                  style: Words.body(quietOnStatement),
                ),
              ],
            ),
          ),
        ),
      ],
    ),
  );
}

/// How far a long form has come, and the way back a step.
class _Steps extends StatelessWidget {
  const _Steps({required this.at, required this.of, this.back});
  final int at;
  final int of;
  final VoidCallback? back;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 48),
      child: Row(
        children: [
          if (back != null)
            Transform.translate(
              offset: const Offset(-12, 0),
              child: CareIconButton(
                'chevronLeft',
                label: 'Back to the step before',
                size: 48,
                iconSize: 22,
                onTap: back,
              ),
            ),
          Text('Step ${at + 1} of $of', style: Words.detail(look.detail, weight: 700)),
          const SizedBox(width: 14),
          for (var i = 0; i < of; i++) ...[
            if (i > 0) const SizedBox(width: 6),
            Expanded(
              child: TweenAnimationBuilder<double>(
                tween: Tween(begin: i < at ? 1 : 0, end: i <= at ? 1 : 0),
                duration: AtriaMotion.spatialDefaultDuration,
                curve: AtriaMotion.effects,
                builder: (context, full, _) => ClipRRect(
                  borderRadius: BorderRadius.circular(3),
                  child: Container(
                    height: 6,
                    color: look.off,
                    alignment: Alignment.centerLeft,
                    child: FractionallySizedBox(
                      widthFactor: full,
                      heightFactor: 1,
                      child: ColoredBox(color: look.next),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

enum Going { idle, working, done }

/// A page's one action: a pill that closes to a circle while it works, then
/// shows a check.
class CareGo extends StatelessWidget {
  const CareGo(
    this.label, {
    super.key,
    required this.phase,
    required this.going,
    required this.done,
    required this.onTap,
  });
  final String label;
  final Going phase;
  final String going;
  final String done;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final idle = phase == Going.idle;
    final height = math.max(56.0, 24 + MediaQuery.textScalerOf(context).scale(22));
    return Semantics(
      liveRegion: !idle,
      child: LayoutBuilder(
        builder: (context, box) => Center(
          heightFactor: 1,
          child: Pressable(
            onTap: idle ? onTap : null,
            radius: height / 2,
            scale: .97,
            ink: look.onNext,
            semanticLabel: switch (phase) {
              Going.idle => label,
              Going.working => going,
              Going.done => done,
            },
            builder: (context, pressed) => AnimatedContainer(
              duration: reduceMotion(context) ? Duration.zero : AtriaMotion.spatialFastDuration,
              curve: AtriaMotion.effects,
              width: idle ? box.maxWidth : height,
              height: height,
              alignment: Alignment.center,
              padding: EdgeInsets.symmetric(horizontal: idle ? 18 : 0),
              decoration: BoxDecoration(
                color: look.next,
                borderRadius: BorderRadius.circular(pressed ? 16 : height / 2),
              ),
              child: switch (phase) {
                // Scaled to the room there is while the pill opens and closes.
                Going.idle => FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(label, style: Words.name(look.onNext)),
                ),
                Going.working => ExcludeSemantics(child: LoadingIndicator(size: 26, color: look.onNext)),
                Going.done => Pop(
                  value: phase,
                  child: AtriaIcon('checkMark', size: 26, color: look.onNext),
                ),
              },
            ),
          ),
        ),
      ),
    );
  }
}

/// "or", between two ways to do the same thing.
class EntryOr extends StatelessWidget {
  const EntryOr({super.key});

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final line = Expanded(child: Container(height: 1, color: look.off));
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Row(
        children: [
          line,
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14),
            child: Text('or', style: Words.detail(look.detail)),
          ),
          line,
        ],
      ),
    );
  }
}

/// Going on with Google, in Google's own colours.
class GoogleGo extends StatelessWidget {
  const GoogleGo({super.key, required this.busy, required this.onTap});
  final bool busy;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final label = busy ? 'Opening Google' : 'Continue with Google';
    return Pressable(
      onTap: busy ? null : onTap,
      radius: 28,
      scale: .97,
      ink: look.next,
      semanticLabel: label,
      builder: (context, pressed) => AnimatedContainer(
        duration: AtriaMotion.spatialFastDuration,
        curve: AtriaMotion.spatialFast,
        constraints: const BoxConstraints(minHeight: 56),
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
        decoration: BoxDecoration(
          color: look.card,
          borderRadius: BorderRadius.circular(pressed ? 16 : 28),
          boxShadow: look.lift,
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            if (busy)
              ExcludeSemantics(child: LoadingIndicator(size: 20, color: look.next))
            else
              SvgPicture.asset('assets/entry/google.svg', width: 20, height: 20, excludeFromSemantics: true),
            const SizedBox(width: 12),
            Flexible(
              child: Text(label, textAlign: TextAlign.center, style: Words.body(look.title, weight: 700)),
            ),
          ],
        ),
      ),
    );
  }
}

/// A short question and the words that answer it: "New here? Create an account".
class EntryElse extends StatelessWidget {
  const EntryElse(this.asks, this.answer, {super.key, required this.onTap});
  final String asks;
  final String answer;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Wrap(
    alignment: WrapAlignment.center,
    crossAxisAlignment: WrapCrossAlignment.center,
    children: [
      Text(asks, style: Words.detail(context.look.detail)),
      CareLink(answer, onTap: onTap),
    ],
  );
}

/// What went wrong, or what was just done, over the fields it is about.
class EntrySays extends StatelessWidget {
  const EntrySays(this.text, {super.key, this.tone = CareTone.bad});
  final String text;
  final CareTone tone;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 18),
    child: CareNotice(text, tone: tone),
  );
}

/// Words with one of them, such as an address, said in bold.
class EntryLine extends StatelessWidget {
  const EntryLine(this.before, this.bold, this.after, {super.key});
  final String before;
  final String bold;
  final String after;

  @override
  Widget build(BuildContext context) => Text.rich(
    TextSpan(
      text: before,
      children: [
        TextSpan(text: bold, style: Words.body(context.look.title, weight: 700)),
        TextSpan(text: after),
      ],
    ),
  );
}
