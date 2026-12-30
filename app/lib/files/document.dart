/// A file Atria makes, described once and drawn twice: as a PDF
/// (files/pdf.dart) and as an Excel workbook (files/workbook.dart), both in the
/// documents' own style (web: utils/export).
library;

import '../l10n/words.dart';

/// The colours of the documents, the web's utils/export/tokens.ts.
abstract final class FileInk {
  static const ground = 'E9F0FD';
  static const surface = 'FFFFFF';
  static const ink = '0D1B34';
  static const ink2 = '2C3D60';
  static const muted = '5A6C8E';
  static const hair = 'DCE5F5';
  static const hair2 = 'E9EFFA';
  static const tint = 'F3F7FF';
  static const p100 = 'E3EDFE';
  static const p200 = 'BFD5FE';
  static const p600 = '2F6BE4';
  static const p700 = '2461DB';
  static const p800 = '1B4FB8';
}

enum FileTone {
  ok('0B7A53', 'E4F4EF'),
  wait('9B5E0E', 'FAEFE3'),
  bad('B93B4C', 'FAE9EB'),
  info('1B4FB8', 'E3EDFE');

  const FileTone(this.ink, this.ground);
  final String ink;
  final String ground;
}

/// What a column holds: words, a count, a share of one, or a reference.
enum FileKind { words, count, share, code }

class FileColumn {
  const FileColumn(this.label, this.wide, {this.kind = FileKind.words});
  final String label;

  /// Its share of the page, beside the others.
  final double wide;
  final FileKind kind;

  bool get figure => kind == FileKind.count || kind == FileKind.share;
}

/// A word on its own coloured ground.
class FileMark {
  const FileMark(this.text, this.tone);
  final String text;
  final FileTone tone;
}

/// A figure at the top, in its own tile. The accented one is the result.
class FileTile {
  const FileTile(this.label, this.value, {this.tone, this.accent = false, this.share = false});
  final String label;
  final Object value;
  final FileTone? tone;
  final bool accent;
  final bool share;
}

/// One table with its heading. A cell is words, a number, a [FileMark] or nothing.
class FilePart {
  const FilePart(this.title, {this.line, required this.columns, required this.rows, required this.none, this.read});
  final String title;
  final String? line;
  final List<FileColumn> columns;
  final List<List<Object?>> rows;

  /// Said in an empty table.
  final String none;

  /// The columns a page has room for; the workbook holds them all.
  final List<int>? read;
}

class FileDocument {
  FileDocument({
    required this.name,
    required this.code,
    required this.kicker,
    required this.title,
    required this.line,
    required this.about,
    this.tiles = const [],
    required this.parts,
    this.notes,
  });

  /// What the file is called, before its ending.
  final String name;

  /// The foot of every page: "ATR-RPT · Weekly report".
  final String code;
  final String kicker;
  final String title;
  final String line;

  /// The hospital, the period, when it was made.
  final List<(String, String)> about;
  final List<FileTile> tiles;
  final List<FilePart> parts;

  /// Something said after the last part, under its own title.
  final (String, List<String>)? notes;

  /// Read here, since the file is made away from the pages, where no language is chosen.
  final String strap = tr('Healthcare appointments');
  final String pageOf = tr('Page {0} of {1}');
}

/// "Atria Weekly report Internal Medicine 28 December to 3 January": only
/// characters every phone and computer keeps.
String fileName(List<String?> parts) => [tr('Atria'), ...parts]
    .where((p) => p != null && p.trim().isNotEmpty)
    .join(' ')
    .replaceAll(RegExp(r'[\\/:*?"<>|]+'), '-')
    .replaceAll(RegExp(r'\s+'), ' ')
    .trim();

/// A number in threes: 1,500.
String inThrees(num n) => n.round().toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]},');

/// A cell as a page says it.
String cellWords(Object? cell, FileKind kind) => switch (cell) {
  null => '',
  FileMark(:final text) => text,
  final num n when kind == FileKind.share => '${(n * 100).round()}%',
  final num n => inThrees(n),
  _ => '$cell',
};
