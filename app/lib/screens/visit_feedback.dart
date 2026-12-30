import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/booking.dart';
import '../patient/week_times.dart' show CareAsk;
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_page.dart';

/// What the patient says of a visit they were seen at (FR-DIR-09, ADR 0041):
/// asked on the visit's own page, for as long as the hospital leaves it open,
/// and once. Nothing is shown where the hospital does not ask, or when the
/// time to answer went by unanswered.
///
/// The form says who reads it before it is sent, because sending is the
/// agreement; and a concern says that it names the visit.

Map<String, String> get _scores => {
  'waitingScore': tr('The wait'),
  'clarityScore': tr('How clearly things were explained'),
  'respectScore': tr('The respect you were shown'),
};
Map<int, String> get _levels => {1: tr('Very poor'), 2: tr('Poor'), 3: tr('Fair'), 4: tr('Good'), 5: tr('Very good')};

class VisitFeedback extends StatefulWidget {
  const VisitFeedback({super.key, required this.api, required this.visitId, required this.doctor});
  final Api api;
  final String visitId;
  final String doctor;

  @override
  State<VisitFeedback> createState() => _VisitFeedbackState();
}

class _VisitFeedbackState extends State<VisitFeedback> {
  Map<String, dynamic>? asked;

  String get path => '/appointments/${Uri.encodeComponent(widget.visitId)}/feedback';

  @override
  void initState() {
    super.initState();
    unawaited(read());
  }

  // Said nowhere when it cannot be read: the visit itself is what the page is for.
  Future<void> read() async {
    try {
      final found = await widget.api.get(path);
      if (mounted) setState(() => asked = found);
    } on ApiError {
      return;
    }
  }

  Future<void> tell() async {
    final said = await showCareSheet<Object>(
      context,
      builder: (_) => _Say(api: widget.api, path: path),
    );
    if (!mounted || said == null) return;
    if (said is Map<String, dynamic>) {
      setState(() => asked = said);
    } else {
      // Answered already on another phone, or the time went by while the form was open.
      unawaited(read());
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final given = asked?['given'] as Map<String, dynamic>?;
    if (asked == null || (given == null && asked!['until'] == null)) return const SizedBox.shrink();
    final comment = given?['comment'] as String?;
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: CareCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(
              header: true,
              child: Text(
                given == null ? tr('How did the visit go?') : tr('What you said'),
                style: Words.name(look.title),
              ),
            ),
            const SizedBox(height: 10),
            if (given == null) ...[
              Text(
                tr('Tell the hospital how your visit with {0} went. It takes a minute.', [widget.doctor]),
                style: Words.body(look.title),
              ),
              const SizedBox(height: 14),
              CarePill(tr('Say how it went'), icon: 'star', kind: PillKind.soft, onTap: () => unawaited(tell())),
            ] else ...[
              for (final (name, says) in [
                for (final score in _scores.entries) (score.value, _levels[given[score.key]] ?? ''),
                (tr('Would you come back?'), given['wouldReturn'] == true ? tr('Yes') : tr('No')),
                if (comment != null && comment.isNotEmpty) (tr('Your comment'), comment),
              ]) ...[
                Text(name, style: Words.detail(look.detail)),
                const SizedBox(height: 2),
                Text(says, style: Words.body(look.title, weight: 600)),
                const SizedBox(height: 14),
              ],
              CareSaid(
                'checkMark',
                given['flagged'] == true
                    ? tr("Thank you. The unit's manager will look into your concern.")
                    : tr('Thank you. The hospital has your answers.'),
                mark: look.goodMark,
                small: true,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _Say extends StatefulWidget {
  const _Say({required this.api, required this.path});
  final Api api;
  final String path;

  @override
  State<_Say> createState() => _SayState();
}

class _SayState extends State<_Say> {
  final scores = <String, int>{};
  bool? again;
  final comment = TextEditingController();
  bool concern = false;
  bool tried = false;
  bool busy = false;
  String? failure;
  final places = <String, GlobalKey>{};

  @override
  void dispose() {
    comment.dispose();
    super.dispose();
  }

  String? _wrong(String name) => switch (name) {
    'again' => again == null ? tr('Choose yes or no.') : null,
    'comment' =>
      concern && comment.text.trim().isEmpty ? tr('Say what happened, so that somebody can look into it.') : null,
    _ => scores[name] == null ? tr('Choose from 1 to 5.') : null,
  };

  Key _place(String id) => places.putIfAbsent(id, GlobalKey.new);

  void _show(String id) => WidgetsBinding.instance.addPostFrameCallback((_) {
    final at = places[id]?.currentContext;
    if (at != null && at.mounted) {
      unawaited(Scrollable.ensureVisible(at, alignment: .2, duration: const Duration(milliseconds: 300)));
    }
  });

  Future<void> send() async {
    final wrong = [..._scores.keys, 'again', 'comment'].where((name) => _wrong(name) != null).firstOrNull;
    if (wrong != null) {
      setState(() => tried = true);
      unawaited(HapticFeedback.heavyImpact());
      _show(wrong);
      return;
    }
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      final said = await widget.api.send('POST', widget.path, {
        ...scores,
        'wouldReturn': again,
        'comment': comment.text.trim(),
        'flagged': concern,
      });
      unawaited(HapticFeedback.mediumImpact());
      if (mounted) Navigator.of(context).pop<Object>(said);
    } on ApiError catch (e) {
      if (!mounted) return;
      if (e.status == 409) return Navigator.of(context).pop<Object>('over');
      setState(() {
        busy = false;
        failure = failureText(e);
      });
      _show('failure');
    }
  }

  Widget _choice<T>(
    String name,
    String label,
    String? beside,
    List<(T, String, String)> options,
    T? value,
    ValueChanged<T> pick,
  ) {
    final look = context.look;
    final wrong = tried ? _wrong(name) : null;
    return Column(
      key: _place(name),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        CareAsk(label, beside: beside),
        const SizedBox(height: 8),
        Row(
          children: [
            for (final (i, (id, shown, said)) in options.indexed) ...[
              if (i > 0) const SizedBox(width: 8),
              Expanded(
                child: CareOption(
                  on: value == id,
                  onTap: busy ? null : () => setState(() => pick(id)),
                  label: said,
                  padding: const EdgeInsets.symmetric(vertical: 10),
                  child: (ink, _) => Center(child: Text(shown, style: Words.body(ink, weight: 700))),
                ),
              ),
            ],
          ],
        ),
        if (wrong != null) ...[
          const SizedBox(height: 7),
          Semantics(liveRegion: true, child: Text(wrong, style: Words.detail(look.bad, weight: 600))),
        ],
        const SizedBox(height: 20),
      ],
    );
  }

  @override
  Widget build(BuildContext context) => CareSheet(
    icon: 'star',
    title: tr('How did the visit go?'),
    line: tr('1 is very poor and 5 is very good. You answer once, and nothing you say changes a price or your care.'),
    held: busy,
    pills: [
      CarePill(tr('Not now'), kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
      CarePill(busy ? tr('Sending') : tr('Send'), busy: busy, onTap: busy ? null : () => unawaited(send())),
    ],
    children: [
      for (final MapEntry(key: name, value: label) in _scores.entries)
        _choice<int>(
          name,
          label,
          scores[name] == null ? tr('1 to 5') : _levels[scores[name]],
          [for (final n in _levels.keys) (n, '$n', '$n, ${_levels[n]}')],
          scores[name],
          (n) => scores[name] = n,
        ),
      _choice<bool>(
        'again',
        tr('Would you come back?'),
        null,
        [(true, tr('Yes'), tr('Yes')), (false, tr('No'), tr('No'))],
        again,
        (yes) => again = yes,
      ),
      CareField(
        key: _place('comment'),
        label: concern ? tr('What happened') : tr('Anything to add (optional)'),
        controller: comment,
        lines: 3,
        max: 1000,
        enabled: !busy,
        capitals: TextCapitalization.sentences,
        wrong: tried ? _wrong('comment') : null,
        onChanged: (_) => setState(() {}),
      ),
      const SizedBox(height: 16),
      CareTick(
        title: tr('This is a concern about safety or how somebody behaved.'),
        line: tr(
          "The unit's manager and the administrator then see which visit it was, so that they can look into it.",
        ),
        on: concern,
        onChanged: busy ? null : (on) => setState(() => concern = on),
      ),
      const SizedBox(height: 16),
      CareSaid(
        'lock',
        tr('Your doctor reads scores and comments only with those of other patients, without your name.'),
        small: true,
      ),
      if (failure != null) ...[
        const SizedBox(height: 14),
        CareNotice(key: _place('failure'), failure!, tone: CareTone.bad),
      ],
    ],
  );
}
