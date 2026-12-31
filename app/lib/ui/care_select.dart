import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import 'care.dart';
import 'care_page.dart';
import 'expressive.dart';
import 'icons.dart';
import 'search.dart';

/// One of the things a [CareSelect] offers: its words, and a line about it.
typedef CarePickOption<T> = ({T value, String label, String? hint});

/// Choosing one of many (web: SelectMenu). Closed, it reads as a field with
/// its label in the edge; pressed, the choices come up in a sheet.
class CareSelect<T> extends StatelessWidget {
  const CareSelect({
    super.key,
    required this.label,
    required this.value,
    required this.options,
    required this.onPick,
    this.icon = 'listOrdered',
    this.help,
    this.wrong,
    this.enabled = true,
  });
  final String label;
  final T value;
  final List<CarePickOption<T>> options;
  final ValueChanged<T> onPick;

  /// Stands before the sheet's title.
  final String icon;
  final String? help;
  final String? wrong;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final chosen = options.where((o) => o.value == value).firstOrNull;
    final ink = wrong != null ? look.bad : look.detail;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        CarePressField(
          label: label,
          words: chosen?.label ?? '',
          wrong: wrong != null,
          onTap: !enabled
              ? null
              : () async {
                  final picked = await pickCare(context, title: label, icon: icon, options: options, value: value);
                  if (picked != null) onPick(picked.value);
                },
        ),
        if (wrong != null || help != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 6, 18, 0),
            child: Text(wrong ?? help!, style: Words.detail(ink, weight: wrong == null ? 400 : 600)),
          ),
      ],
    );
  }
}

/// A field that is pressed rather than typed in, with its label in the edge.
class CarePressField extends StatelessWidget {
  const CarePressField({
    super.key,
    required this.label,
    required this.words,
    required this.onTap,
    this.wrong = false,
    this.icon = 'chevronDown',
  });
  final String label;
  final String words;
  final VoidCallback? onTap;
  final bool wrong;
  final String icon;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Padding(
      // Room for the label, which stands on the edge.
      padding: const EdgeInsets.only(top: 8),
      child: Pressable(
        onTap: onTap,
        radius: 18,
        scale: .985,
        ink: look.next,
        semanticLabel: '$label, $words',
        builder: (context, pressed) => Stack(
          clipBehavior: Clip.none,
          children: [
            AnimatedContainer(
              duration: AtriaMotion.spatialFastDuration,
              curve: AtriaMotion.spatialFast,
              width: double.infinity,
              constraints: const BoxConstraints(minHeight: 56),
              padding: const EdgeInsets.fromLTRB(18, 10, 14, 10),
              decoration: BoxDecoration(
                color: look.card,
                borderRadius: BorderRadius.circular(pressed ? 12 : 18),
                border: Border.all(color: wrong ? look.badMark : look.edge, width: 1.5),
              ),
              child: Row(
                children: [
                  Expanded(child: Text(words, style: Words.body(look.title, weight: 600).copyWith(fontSize: 16))),
                  const SizedBox(width: 8),
                  AtriaIcon(icon, size: 18, color: look.detail),
                ],
              ),
            ),
            Positioned(
              left: 13,
              top: -9,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 5),
                color: look.card,
                child: Text(label, style: Words.small(wrong ? look.bad : look.detail, weight: 700)),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// The choices in a sheet: chips where each is a word or two, rows where one
/// has something said about it. Answers with the one pressed.
Future<CarePickOption<T>?> pickCare<T>(
  BuildContext context, {
  required String title,
  required List<CarePickOption<T>> options,
  T? value,
  String line = 'Press one to choose it.',
  String icon = 'listOrdered',
}) => showCareSheet<CarePickOption<T>>(
  context,
  builder: (sheet) {
    void pick(CarePickOption<T> option) => Navigator.of(sheet).pop(option);
    final said = options.any((o) => o.hint != null);
    return CareSheet(
      icon: icon,
      title: title,
      line: tr(line),
      pills: [CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
      children: [
        if (said)
          _PickRows(options: options, value: value, icon: icon, onPick: pick)
        else
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final option in options)
                CareChoice(option.label, on: option.value == value, onTap: () => pick(option)),
            ],
          ),
      ],
    );
  },
);

/// Choices as rows, with a search over them once there are many.
class _PickRows<T> extends StatefulWidget {
  const _PickRows({required this.options, required this.value, required this.icon, required this.onPick});
  final String icon;
  final List<CarePickOption<T>> options;
  final T? value;
  final ValueChanged<CarePickOption<T>> onPick;

  @override
  State<_PickRows<T>> createState() => _PickRowsState<T>();
}

class _PickRowsState<T> extends State<_PickRows<T>> {
  /// As many as are read at a glance (web: SelectMenu's searchable).
  static const _many = 8;
  final words = TextEditingController();

  @override
  void dispose() {
    words.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final asked = words.text.trim();
    final shown = [
      for (final option in widget.options)
        if (asked.isEmpty || rank([option.label, option.hint].nonNulls.join(' '), asked) > 0) option,
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (widget.options.length > _many) ...[
          SearchSuggest(
            controller: words,
            placeholder: tr('Search'),
            onChanged: (_) => setState(() {}),
            groups: const [],
          ),
          const SizedBox(height: 12),
        ],
        if (shown.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 12),
            child: Text(tr('Nothing here matches "{0}"', [asked]), style: Words.body(look.detail)),
          ),
        for (final (i, option) in shown.indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          CareRow(
            icon: widget.icon,
            title: option.label,
            detail: option.hint,
            fill: look.ground,
            on: option.value == widget.value ? look.nextInk : null,
            onTap: () => widget.onPick(option),
          ),
        ],
      ],
    );
  }
}

/// What a list shows now, in words that open the other choices.
class CarePicked extends StatelessWidget {
  const CarePicked({super.key, required this.words, required this.hint, required this.onTap});
  final String words;

  /// What pressing it does, for who hears the page.
  final String hint;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Pressable(
      onTap: onTap,
      radius: 14,
      ink: look.next,
      semanticLabel: '$words. $hint',
      builder: (context, _) => Container(
        constraints: const BoxConstraints(minHeight: 44),
        padding: const EdgeInsets.symmetric(horizontal: 4),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(child: Text(words, style: Words.body(look.onSoft, weight: 700))),
            const SizedBox(width: 8),
            AtriaIcon('chevronDown', size: 16, color: look.onSoft),
          ],
        ),
      ),
    );
  }
}
