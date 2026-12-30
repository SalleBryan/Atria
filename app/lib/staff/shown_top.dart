import 'package:flutter/material.dart';

import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';
import 'day.dart' show StaffTop;

/// The head of a page that reads back over a time: its name, the step to the
/// time before and after, and in words what is shown, pressed to change it.
class ShownTop extends StatelessWidget {
  const ShownTop(
    this.title, {
    super.key,
    required this.words,
    required this.hint,
    required this.onChange,
    this.back,
    this.next,
    this.onBack,
    this.onNext,
    this.tools = const [],
  });
  final String title;
  final String words;

  /// What pressing the words does, for who hears the page.
  final String hint;
  final VoidCallback onChange;

  /// What the arrows are called; there are none without a name.
  final String? back;
  final String? next;

  /// Null where there is nothing further that way.
  final VoidCallback? onBack;
  final VoidCallback? onNext;
  final List<Widget> tools;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    Widget turn(String icon, String label, VoidCallback? onTap) => Opacity(
      opacity: onTap == null ? .4 : 1,
      child: CareIconButton(icon, label: label, fill: look.card, onTap: onTap),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        StaffTop(
          title,
          tools: [
            if (back != null) turn('chevronLeft', back!, onBack),
            if (next != null) turn('chevronRight', next!, onNext),
            ...tools,
          ],
        ),
        CarePicked(words: words, hint: hint, onTap: onChange),
      ],
    );
  }
}

/// A question answered with one of a few words, in a sheet that changes what is shown.
class ChoiceLine<T> extends StatelessWidget {
  const ChoiceLine(this.title, {super.key, required this.options, required this.value, required this.onPick});
  final String title;
  final List<(T, String)> options;
  final T value;
  final ValueChanged<T> onPick;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Text(title, style: Words.detail(context.look.detail, weight: 700)),
      const SizedBox(height: 9),
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [for (final (id, label) in options) CareChoice(label, on: id == value, onTap: () => onPick(id))],
      ),
    ],
  );
}
