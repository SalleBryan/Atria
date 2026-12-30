import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
import '../auth/forms.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import 'care.dart';
import 'care_field.dart';
import 'care_page.dart';
import 'expressive.dart';
import 'icons.dart';

/// What is wrong with a form, and when to say so: once a field has been left,
/// or the form was sent, and no longer the moment it is right. A form sent
/// with something wrong shakes, and its first wrong field comes into view.
class CareForm extends ChangeNotifier {
  CareForm(this.rules);

  /// Each field, with what is wrong with it now, or null.
  final Map<String, String? Function()> rules;
  final _left = <String>{};
  final _nodes = <String, FocusNode>{};
  final _places = <String, GlobalKey>{};

  /// How often it was refused, which is what shakes it.
  int refusals = 0;

  FocusNode node(String field) => _nodes.putIfAbsent(field, () {
    final made = FocusNode();
    made.addListener(() {
      if (made.hasFocus) return;
      _left.add(field);
      notifyListeners();
    });
    return made;
  });

  Key place(String field) => _places.putIfAbsent(field, GlobalKey.new);

  String? said(String field) => _left.contains(field) ? rules[field]!() : null;

  /// True when everything is right and it may be sent.
  bool ready() {
    _left.addAll(rules.keys);
    final wrong = rules.keys.where((field) => rules[field]!() != null).firstOrNull;
    if (wrong != null) refuse(wrong);
    notifyListeners();
    return wrong == null;
  }

  /// Shakes, whatever the reason, with [field] in view.
  void refuse([String? field]) {
    refusals++;
    unawaited(HapticFeedback.heavyImpact());
    notifyListeners();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final at = _places[field]?.currentContext;
      if (at != null && at.mounted) {
        unawaited(Scrollable.ensureVisible(at, alignment: .3, duration: const Duration(milliseconds: 300)));
      }
    });
  }

  @override
  void dispose() {
    for (final node in _nodes.values) {
      node.dispose();
    }
    super.dispose();
  }
}

/// Shakes what is in it each time [times] goes up.
class CareShake extends StatelessWidget {
  const CareShake({super.key, required this.times, required this.child});
  final int times;
  final Widget child;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(begin: 0, end: times.toDouble()),
    duration: times == 0 || reduceMotion(context) ? Duration.zero : const Duration(milliseconds: 420),
    builder: (context, at, child) {
      final along = at - at.floorToDouble();
      return Transform.translate(offset: Offset(math.sin(along * math.pi * 6) * 9 * (1 - along), 0), child: child);
    },
    child: child,
  );
}

/// A mobile number, with the home country's code before it.
class CarePhoneField extends StatelessWidget {
  const CarePhoneField({
    super.key,
    required this.controller,
    this.focus,
    this.wrong,
    this.help,
    this.enabled = true,
    this.action,
    this.onChanged,
    this.label = 'Mobile number',
  });
  final TextEditingController controller;
  final String label;
  final FocusNode? focus;
  final String? wrong;
  final String? help;
  final bool enabled;
  final TextInputAction? action;
  final ValueChanged<String>? onChanged;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: controller,
    builder: (context, _) => CareField(
      label: tr(label),
      icon: 'phone',
      controller: controller,
      focus: focus,
      // A number written with its own country's code needs no other.
      before: controller.text.trimLeft().startsWith('+') ? null : '$homeDialCode ',
      keyboard: TextInputType.phone,
      formatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9 +]'))],
      autofill: const [AutofillHints.telephoneNumberNational],
      action: action,
      enabled: enabled,
      wrong: wrong,
      help: help,
      onChanged: onChanged,
    ),
  );
}

/// A date of birth: typed as day, month and year, or chosen on a calendar.
class CareBornField extends StatelessWidget {
  const CareBornField({
    super.key,
    required this.controller,
    this.label = 'Date of birth',
    this.focus,
    this.wrong,
    this.enabled = true,
    this.action,
    this.onChanged,
    this.help = 'Day, month and year, such as 02/04/1990.',
    this.yearsBack = 30,
  });
  final TextEditingController controller;
  final String label;
  final FocusNode? focus;
  final String? wrong;
  final bool enabled;
  final TextInputAction? action;
  final ValueChanged<String>? onChanged;

  final String help;

  /// Where the calendar opens while nothing is written.
  final int yearsBack;

  Future<void> _choose(BuildContext context) async {
    final now = DateTime.now();
    String iso(DateTime d) => d.toIso8601String().substring(0, 10);
    final picked = await pickCareDate(
      context,
      value: birthDate(controller.text) ?? iso(DateTime(now.year - yearsBack, now.month)),
      first: '1900-01-01',
      last: iso(now),
      title: tr(label),
      years: true,
    );
    if (picked == null) return;
    controller.text = maskedDate(DateTime.parse(picked));
    onChanged?.call(controller.text);
  }

  @override
  Widget build(BuildContext context) => CareField(
    label: tr(label),
    icon: 'user',
    controller: controller,
    focus: focus,
    keyboard: TextInputType.number,
    formatters: [DateMask()],
    autofill: const [AutofillHints.birthday],
    action: action,
    enabled: enabled,
    wrong: wrong,
    help: tr(help),
    onChanged: onChanged,
    end: CareIconButton(
      'calendar',
      label: tr('Choose from a calendar'),
      size: 48,
      iconSize: 20,
      color: context.look.nextInk,
      onTap: enabled ? () => unawaited(_choose(context)) : null,
    ),
  );
}

/// A code of six digits in six boxes. One field takes them all, so the
/// keyboard, pasting and the phone's own code filling work as anywhere.
class CareCode extends StatefulWidget {
  const CareCode({super.key, required this.controller, this.onComplete, this.wrong = false, this.enabled = true});
  final TextEditingController controller;
  final VoidCallback? onComplete;
  final bool wrong;
  final bool enabled;
  static const digits = 6;

  @override
  State<CareCode> createState() => _CareCodeState();
}

class _CareCodeState extends State<CareCode> {
  final focus = FocusNode();
  String last = '';

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_changed);
    focus.addListener(_shown);
  }

  void _shown() => setState(() {});

  void _changed() {
    final now = widget.controller.text;
    setState(() {});
    if (now != last && now.length == CareCode.digits) widget.onComplete?.call();
    last = now;
  }

  @override
  void dispose() {
    widget.controller.removeListener(_changed);
    focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final code = widget.controller.text;
    final at = code.length.clamp(0, CareCode.digits - 1);
    return Stack(
      children: [
        ExcludeSemantics(
          child: Row(
            children: [
              for (var i = 0; i < CareCode.digits; i++) ...[
                if (i > 0) const SizedBox(width: 8),
                Expanded(
                  child: AnimatedContainer(
                    duration: AtriaMotion.spatialFastDuration,
                    curve: AtriaMotion.spatialFast,
                    height: 60,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: i < code.length ? look.soft : look.card,
                      borderRadius: BorderRadius.circular(i < code.length ? 16 : 20),
                      border: Border.all(
                        color: widget.wrong
                            ? look.badMark
                            : focus.hasFocus && i == at
                            ? look.nextInk
                            : (i < code.length ? look.soft : look.edge),
                        width: focus.hasFocus && i == at ? 2.5 : 1.5,
                      ),
                    ),
                    child: i < code.length
                        ? Pop(
                            value: code[i],
                            child: MediaQuery.withClampedTextScaling(
                              maxScaleFactor: 1.2,
                              child: Text(code[i], style: Words.heading(look.title)),
                            ),
                          )
                        : null,
                  ),
                ),
              ],
            ],
          ),
        ),
        Positioned.fill(
          child: Opacity(
            opacity: 0,
            alwaysIncludeSemantics: true,
            child: TextField(
              controller: widget.controller,
              focusNode: focus,
              enabled: widget.enabled,
              autofocus: true,
              showCursor: false,
              enableInteractiveSelection: false,
              keyboardType: TextInputType.number,
              autofillHints: const [AutofillHints.oneTimeCode],
              maxLength: CareCode.digits,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: InputDecoration(counterText: '', labelText: tr('The 6 digits')),
            ),
          ),
        ),
      ],
    );
  }
}

/// A password and the same again, with the rules it has to meet ticked off as
/// they are met. The form around it has the rules 'password' and 'again'.
class CarePasswords extends StatelessWidget {
  const CarePasswords({
    super.key,
    required this.form,
    required this.password,
    required this.again,
    required this.onChanged,
    this.label = 'Password',
    this.enabled = true,
    this.onDone,
  });
  final CareForm form;
  final TextEditingController password;
  final TextEditingController again;
  final ValueChanged<String> onChanged;
  final String label;
  final bool enabled;
  final VoidCallback? onDone;

  /// What is wrong with the two of them, for [CareForm].
  static Map<String, String? Function()> rules(TextEditingController password, TextEditingController again) => {
    'password': () => password.text.isEmpty
        ? tr('Choose a password')
        : (passwordRules(password.text).every((rule) => rule.met) ? null : tr('Meet every rule below')),
    'again': () => again.text.isEmpty
        ? tr('Type the password again')
        : (again.text == password.text ? null : tr('The two passwords do not match')),
  };

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        CareField(
          key: form.place('password'),
          label: tr(label),
          icon: 'lock',
          controller: password,
          focus: form.node('password'),
          secret: true,
          autofill: const [AutofillHints.newPassword],
          action: TextInputAction.next,
          enabled: enabled,
          wrong: form.said('password'),
          onChanged: onChanged,
        ),
        const SizedBox(height: 12),
        for (final rule in passwordRules(password.text))
          Semantics(
            label: '${rule.label}, ${rule.met ? tr('met') : tr('not met yet')}',
            excludeSemantics: true,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
              child: Row(
                children: [
                  AnimatedContainer(
                    duration: AtriaMotion.spatialFastDuration,
                    curve: AtriaMotion.spatialFast,
                    width: 20,
                    height: 20,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: rule.met ? look.goodSoft : look.soft,
                      borderRadius: BorderRadius.circular(rule.met ? 10 : 7),
                    ),
                    child: rule.met ? AtriaIcon('checkMark', size: 12, color: look.good) : null,
                  ),
                  const SizedBox(width: 10),
                  Expanded(child: Text(rule.label, style: Words.detail(rule.met ? look.title : look.detail))),
                ],
              ),
            ),
          ),
        const SizedBox(height: 16),
        CareField(
          key: form.place('again'),
          label: tr('Confirm password'),
          icon: 'lock',
          controller: again,
          focus: form.node('again'),
          secret: true,
          autofill: const [AutofillHints.newPassword],
          action: TextInputAction.done,
          enabled: enabled,
          wrong: form.said('again'),
          onChanged: onChanged,
          onDone: onDone,
        ),
      ],
    );
  }
}

/// Another code, once the last one has had a minute to arrive.
class CareAgain extends StatefulWidget {
  const CareAgain({super.key, required this.onTap, this.waiting = true});

  /// Sends it. What it throws is said by the page, and no time is counted.
  final Future<void> Function() onTap;

  /// A code has just gone out already.
  final bool waiting;
  static const wait = 60;

  @override
  State<CareAgain> createState() => _CareAgainState();
}

class _CareAgainState extends State<CareAgain> {
  late int left = widget.waiting ? CareAgain.wait : 0;
  bool busy = false;
  Timer? timer;

  @override
  void initState() {
    super.initState();
    if (left > 0) _count();
  }

  void _count() {
    timer?.cancel();
    timer = Timer.periodic(const Duration(seconds: 1), (t) {
      setState(() => left--);
      if (left <= 0) t.cancel();
    });
  }

  Future<void> _send() async {
    setState(() => busy = true);
    try {
      await widget.onTap();
      left = CareAgain.wait;
      if (mounted) _count();
    } on Object catch (_) {
      // Said by the page.
    }
    if (mounted) setState(() => busy = false);
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => left > 0
      ? Padding(
          padding: const EdgeInsets.symmetric(vertical: 13),
          child: Text(
            tr('New code in {0}:{1}', [left ~/ 60, '${left % 60}'.padLeft(2, '0')]),
            style: Words.detail(context.look.detail, weight: 700),
          ),
        )
      : CareLink(
          busy ? tr('Sending a new code') : tr('Send a new code'),
          onTap: busy ? null : () => unawaited(_send()),
        );
}
