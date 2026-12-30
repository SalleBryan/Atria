import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
import '../theme/look.dart';
import 'care.dart';
import 'icons.dart';

/// A field with its name inside the outline: the name floats into the line
/// once somebody is in it or has written something. What is wrong is said
/// under it, and the outline turns red.
class CareField extends StatefulWidget {
  const CareField({
    super.key,
    required this.label,
    required this.controller,
    this.icon,
    this.wrong,
    this.help,
    this.lines = 1,
    this.max,
    this.secret = false,
    this.enabled = true,
    this.keyboard,
    this.autofill,
    this.formatters,
    this.action,
    this.capitals = TextCapitalization.none,
    this.before,
    this.end,
    this.focus,
    this.onChanged,
    this.onDone,
  });
  final String label;
  final TextEditingController controller;
  final String? icon;
  final String? wrong;
  final String? help;

  /// More than one, and it grows with what is written, up to twice that.
  final int lines;
  final int? max;

  /// A password: hidden, with an eye to show it.
  final bool secret;
  final bool enabled;
  final TextInputType? keyboard;
  final Iterable<String>? autofill;
  final List<TextInputFormatter>? formatters;
  final TextInputAction? action;
  final TextCapitalization capitals;

  /// Fixed words before what is typed, such as a country's code.
  final String? before;

  /// A button at the end, such as a calendar.
  final Widget? end;
  final FocusNode? focus;
  final ValueChanged<String>? onChanged;
  final VoidCallback? onDone;

  @override
  State<CareField> createState() => _CareFieldState();
}

class _CareFieldState extends State<CareField> {
  late bool hidden = widget.secret;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final wrong = widget.wrong != null;
    OutlineInputBorder edge(Color color, double width) => OutlineInputBorder(
      borderRadius: BorderRadius.circular(18),
      borderSide: BorderSide(color: color, width: width),
    );
    final icon = widget.icon;
    return TextField(
      controller: widget.controller,
      focusNode: widget.focus,
      enabled: widget.enabled,
      obscureText: hidden,
      minLines: widget.lines,
      maxLines: widget.lines == 1 ? 1 : widget.lines * 2,
      maxLength: widget.max,
      keyboardType: widget.keyboard ?? (widget.lines > 1 ? TextInputType.multiline : null),
      autofillHints: widget.autofill,
      inputFormatters: widget.formatters,
      textInputAction: widget.action,
      textCapitalization: widget.capitals,
      onChanged: widget.onChanged,
      onSubmitted: widget.onDone == null ? null : (_) => widget.onDone!(),
      onTapOutside: (_) => FocusManager.instance.primaryFocus?.unfocus(),
      // Sixteen, so nothing zooms or strains while typing.
      style: Words.body(widget.enabled ? look.title : look.detail).copyWith(fontSize: 16),
      decoration: InputDecoration(
        labelText: widget.label,
        labelStyle: Words.body(look.detail).copyWith(fontSize: 16),
        floatingLabelStyle: WidgetStateTextStyle.resolveWith(
          (states) => Words.body(
            wrong ? look.bad : (states.contains(WidgetState.focused) ? look.nextInk : look.detail),
            weight: 700,
          ).copyWith(fontSize: 16),
        ),
        alignLabelWithHint: true,
        errorText: widget.wrong,
        errorMaxLines: 4,
        errorStyle: Words.detail(look.bad, weight: 600),
        helperText: widget.help,
        helperMaxLines: 4,
        helperStyle: Words.detail(look.detail),
        counterText: '',
        filled: true,
        fillColor: look.card,
        contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 17),
        prefixIconConstraints: const BoxConstraints(minWidth: 48),
        prefixIcon: icon == null
            ? null
            : Padding(
                padding: const EdgeInsets.only(left: 18, right: 12),
                child: AtriaIcon(icon, size: 19, color: wrong ? look.bad : look.nextInk),
              ),
        prefixText: widget.before,
        prefixStyle: Words.body(look.title, weight: 700).copyWith(fontSize: 16),
        suffixIcon: widget.secret
            ? CareIconButton(
                hidden ? 'eye' : 'eyeOff',
                label: hidden ? tr('Show password') : tr('Hide password'),
                size: 48,
                iconSize: 20,
                color: look.detail,
                onTap: () => setState(() => hidden = !hidden),
              )
            : widget.end,
        enabledBorder: edge(look.edge, 1.5),
        disabledBorder: edge(look.hair, 1.5),
        focusedBorder: edge(look.nextInk, 2.5),
        errorBorder: edge(look.badMark, 1.5),
        focusedErrorBorder: edge(look.badMark, 2.5),
      ),
    );
  }
}
