import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'l10n/words.dart';

/// What the app remembers about this device apart from tokens: whether the
/// onboarding has been seen, so it shows on first launch only, and whether it
/// is read in light, in dark, or as the device is, and in which language. Read
/// before anything is drawn, so the wrong one is never seen.
class AppPrefs extends ChangeNotifier {
  AppPrefs({this.onboarded = false, this._theme = ThemeMode.system, this._store});
  final FlutterSecureStorage? _store;
  bool onboarded;

  ThemeMode _theme;
  ThemeMode get theme => _theme;

  /// A phone at night and a tablet by day may well differ, so it stays on this device.
  set theme(ThemeMode next) {
    if (next == _theme) return;
    _theme = next;
    notifyListeners();
    unawaited(_keep(_themeKey, next.name));
  }

  /// Read in another language from now on, and the next time too. False when
  /// its words could not be had: the pages then stay as they are.
  Future<bool> readIn(Language next) async {
    if (next == Reading.language) return true;
    if (!await Reading.readIn(next)) return false;
    notifyListeners();
    unawaited(_keep(_languageKey, next.code));
    return true;
  }

  static const _key = 'atria.onboarded';
  static const _languageKey = 'atria.language';
  static const _themeKey = 'atria.theme';

  static Future<AppPrefs> load() async {
    const store = FlutterSecureStorage();
    // A store that cannot be read shows the onboarding again; nothing worse.
    Future<String?> read(String key) async {
      try {
        return await store.read(key: key);
      } catch (_) {
        return null;
      }
    }

    final (seen, theme, language) = await (read(_key), read(_themeKey), read(_languageKey)).wait;
    // Never chosen: the device's own language, where the app has it.
    final device = WidgetsBinding.instance.platformDispatcher.locale.languageCode;
    await Reading.readIn(Language.of(language) ?? Language.of(device) ?? Language.en);
    return AppPrefs(
      onboarded: seen == 'yes',
      theme: ThemeMode.values.asNameMap()[theme] ?? ThemeMode.system,
      store: store,
    );
  }

  Future<void> markOnboarded() {
    onboarded = true;
    return _keep(_key, 'yes');
  }

  Future<void> _keep(String key, String value) async {
    try {
      await _store?.write(key: key, value: value);
    } catch (_) {
      // It holds until the app is closed.
    }
  }
}

class PrefsScope extends InheritedNotifier<AppPrefs> {
  const PrefsScope({super.key, required AppPrefs prefs, required super.child}) : super(notifier: prefs);

  static AppPrefs of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<PrefsScope>()!.notifier!;
}
