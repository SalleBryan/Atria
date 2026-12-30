import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../prefs.dart';
import '../staff/shown_top.dart' show ChoiceLine;
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart' show say;

/// Light, dark, or as the device has it (web: ThemeSwitcher).
Map<ThemeMode, ({String icon, String label, String line})> get themes => {
  ThemeMode.light: (label: tr('Light'), line: tr('Bright, for the day'), icon: 'sun'),
  ThemeMode.dark: (label: tr('Dark'), line: tr('Easy on the eyes at night'), icon: 'moon'),
  ThemeMode.system: (label: tr('As the device'), line: tr('Changes when your device does'), icon: 'device'),
};

Future<void> chooseTheme(BuildContext context) async {
  final prefs = PrefsScope.of(context);
  final picked = await showCareSheet<ThemeMode>(
    context,
    builder: (sheet) => CareSheet(
      icon: themes[prefs.theme]!.icon,
      title: tr('Theme'),
      line: tr('It stays on this device.'),
      pills: [CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
      children: [
        for (final MapEntry(key: mode, value: it) in themes.entries) ...[
          if (mode != ThemeMode.light) const SizedBox(height: 10),
          CareRow(
            icon: it.icon,
            title: it.label,
            detail: it.line,
            fill: sheet.look.ground,
            on: mode == prefs.theme ? sheet.look.nextInk : null,
            onTap: () => Navigator.of(sheet).pop(mode),
          ),
        ],
      ],
    ),
  );
  if (picked != null) prefs.theme = picked;
}

/// The way to it from Account.
class ThemeRow extends StatelessWidget {
  const ThemeRow({super.key});

  @override
  Widget build(BuildContext context) {
    final now = themes[PrefsScope.of(context).theme]!;
    return CareRow(icon: now.icon, title: tr('Theme'), detail: now.label, onTap: () => unawaited(chooseTheme(context)));
  }
}

/// The language of the app, and of the messages to whoever is signed in (web: LanguageSwitcher).
Future<void> chooseLanguage(BuildContext context) async {
  final picked = await showCareSheet<Language>(
    context,
    builder: (sheet) => CareSheet(
      icon: 'globe',
      title: tr('Language'),
      line: tr('The app, your texts and your emails come in it.'),
      pills: [CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
      children: [
        for (final language in Language.values) ...[
          if (language != Language.en) const SizedBox(height: 10),
          CareRow(
            icon: 'globe',
            title: language.name,
            fill: sheet.look.ground,
            on: language == Reading.language ? sheet.look.nextInk : null,
            onTap: () => Navigator.of(sheet).pop(language),
          ),
        ],
      ],
    ),
  );
  if (picked != null && context.mounted) await _read(context, picked);
}

Future<void> _read(BuildContext context, Language language) async {
  final done = await PrefsScope.of(context).readIn(language);
  if (!done && context.mounted) say(context, tr('That language could not be opened. Try again.'));
}

class LanguageRow extends StatelessWidget {
  const LanguageRow({super.key});

  @override
  Widget build(BuildContext context) => CareRow(
    icon: 'globe',
    title: tr('Language'),
    detail: Reading.language.name,
    onTap: () => unawaited(chooseLanguage(context)),
  );
}

/// Both, small, on the pages before anybody is signed in. The choices take
/// effect behind the sheet, so they are seen before it is closed.
class LookButton extends StatelessWidget {
  const LookButton({super.key, this.color});
  final Color? color;

  @override
  Widget build(BuildContext context) => CareIconButton(
    'globe',
    label: tr('Language and theme'),
    color: color,
    onTap: () => unawaited(
      showCareSheet<void>(
        context,
        builder: (sheet) => ListenableBuilder(
          listenable: PrefsScope.of(sheet),
          builder: (sheet, _) => CareSheet(
            icon: 'globe',
            title: tr('Language and theme'),
            line: tr('You can change both later, in your account.'),
            pills: [CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
            children: [
              ChoiceLine<Language>(
                tr('Language'),
                options: [for (final language in Language.values) (language, language.name)],
                value: Reading.language,
                onPick: (language) => unawaited(_read(sheet, language)),
              ),
              const SizedBox(height: 18),
              ChoiceLine<ThemeMode>(
                tr('Theme'),
                options: [for (final MapEntry(key: mode, value: it) in themes.entries) (mode, it.label)],
                value: PrefsScope.of(sheet).theme,
                onPick: (mode) => PrefsScope.of(sheet).theme = mode,
              ),
            ],
          ),
        ),
      ),
    ),
  );
}
