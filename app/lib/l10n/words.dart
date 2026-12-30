import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

/// The languages the app is read in, the same as the web's (NFR-L10N-01).
enum Language {
  en('English'),
  fr('Français'),
  pcm('Pidgin');

  const Language(this.name);

  /// As somebody who reads it calls it.
  final String name;

  String get code => toString().split('.').last;

  static Language? of(Object? code) => values.where((l) => l.code == code).firstOrNull;
}

/// The language being read. English needs no table: every sentence is written
/// in it where it is used, and assets/l10n/fr.json and pcm.json give the others
/// by that English. test/words_test.dart finds any sentence a table lacks.
abstract final class Reading {
  static Language language = Language.en;
  static final Map<Language, Map<String, String>> _tables = {Language.en: const {}};

  static Map<String, String> get table => _tables[language]!;

  static void hold(Language language, String json) =>
      _tables[language] = (jsonDecode(json) as Map<String, dynamic>).cast<String, String>();

  /// Read in [next]. When its words cannot be had, the app stays as it is.
  static Future<bool> readIn(Language next) async {
    if (!_tables.containsKey(next)) {
      try {
        final bytes = await rootBundle.load('assets/l10n/${next.code}.json');
        hold(next, utf8.decode(Uint8List.sublistView(bytes)));
      } catch (_) {
        return false;
      }
    }
    language = next;
    return true;
  }

  /// Told of a sentence the table lacks, by the tests.
  static void Function(String english)? lacking;

  /// One, in a sentence: French says nought in the singular too.
  static bool one(int n) => n == 1 || (n == 0 && language == Language.fr);
}

final _hole = RegExp(r'\{(\d+)\}');

/// A sentence in the language being read. Holes are numbered, `{0}`, since
/// another language may need them in another order. Where one English word
/// is two in another language, [about] says which: "Free#fee" in the tables.
String tr(String english, [List<Object?> holes = const [], String? about]) {
  final words =
      (about == null ? null : Reading.table['$english#$about']) ?? Reading.table[english] ?? _english(english);
  return holes.isEmpty ? words : filled(words, holes);
}

String _english(String english) {
  if (Reading.language != Language.en) Reading.lacking?.call(english);
  return english;
}

/// Words the record keeps in English, whatever the reader's language: shown
/// through [tr], sent as they are.
String kept(String english) => english;

String filled(String words, List<Object?> holes) => words.replaceAllMapped(_hole, (m) => '${holes[int.parse(m[1]!)]}');

/// Draws every page again. A page that never changes otherwise is told too,
/// and nobody loses their place or what they have typed.
void drawAgain(BuildContext context) {
  void again(Element element) {
    element.markNeedsBuild();
    element.visitChildren(again);
  }

  (context as Element).visitChildren(again);
}
