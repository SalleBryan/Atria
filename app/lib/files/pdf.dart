import 'dart:math';
import 'dart:typed_data';

import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

import '../l10n/words.dart';
import 'document.dart';

/// The documents' three faces (assets/files), read once by files/download.dart.
const fileFaces = [
  'PlusJakartaSans-Medium',
  'PlusJakartaSans-SemiBold',
  'PlusJakartaSans-Bold',
  'Outfit-600',
  'Outfit-700',
  'IBMPlexMono_500',
  'IBMPlexMono_600',
];

PdfColor _c(String hex) => PdfColor.fromInt(0xFF000000 | int.parse(hex, radix: 16));
const _mm = PdfPageFormat.mm;
const _side = 14 * _mm;
final _across = PdfPageFormat.a4.width - 2 * _side;

class _Faces {
  _Faces(Map<String, Uint8List> files)
    : medium = _of(files, 0),
      semi = _of(files, 1),
      bold = _of(files, 2),
      wide = _of(files, 3),
      title = _of(files, 4),
      code = _of(files, 5),
      codeBold = _of(files, 6),
      _files = files;
  final Map<String, Uint8List> _files;

  /// Kept apart from the file, so measuring puts nothing in it.
  late final _rulers = [
    for (final i in const [2, 1, 5]) PdfTtfFont(PdfDocument(), ByteData.sublistView(_files[fileFaces[i]]!)),
  ];
  late final _measured = <(int, String), double>{};

  /// How wide the longest single word of [text] stands.
  double longest(String text, {bool head = false, bool code = false}) {
    final (at, size, spread) = head
        ? (0, 6.6, .08)
        : code
        ? (2, 8.0, .0)
        : (1, 8.4, .0);
    return text.split(RegExp(r'\s+')).fold(0, (most, word) {
      final wide = _measured.putIfAbsent((at, word), () => _rulers[at].stringMetrics(word).advanceWidth);
      return max(most, wide * size + word.length * spread * size);
    });
  }

  final pw.Font medium, semi, bold, wide, title, code, codeBold;

  static pw.Font _of(Map<String, Uint8List> files, int i) => pw.Font.ttf(ByteData.sublistView(files[fileFaces[i]]!));
}

/// The document as a PDF: the blue cover with the mark and the details, the
/// figures in tiles, then each part under its number. A4, on the platform's
/// pale ground, with the code and "Page n of m" at the foot (web: export/pdf.ts).
Future<Uint8List> pdfOf(FileDocument d, Map<String, Uint8List> files) {
  final f = _Faces(files);
  final pdf = pw.Document(title: d.name, author: 'Atria', creator: 'Atria');
  pdf.addPage(
    pw.MultiPage(
      maxPages: 3000,
      pageTheme: pw.PageTheme(
        pageFormat: PdfPageFormat.a4,
        margin: const pw.EdgeInsets.fromLTRB(_side, 15 * _mm, _side, 12 * _mm),
        theme: pw.ThemeData.withFont(base: f.medium, bold: f.bold),
        buildBackground: (_) => pw.FullPage(ignoreMargins: true, child: pw.Container(color: _c(FileInk.ground))),
      ),
      footer: (page) => pw.Padding(
        padding: const pw.EdgeInsets.only(top: 10),
        child: pw.Row(
          mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
          children: [
            pw.Text(d.code, style: _style(f.codeBold, 8, FileInk.muted)),
            pw.Text(filled(d.pageOf, [page.pageNumber, page.pagesCount]), style: _style(f.medium, 8, FileInk.muted)),
          ],
        ),
      ),
      build: (_) => [
        _cover(d, f),
        if (d.tiles.isNotEmpty) ...[pw.SizedBox(height: 18), _tiles(d.tiles, f)],
        for (final (i, part) in d.parts.indexed) ...[
          // A heading keeps its table's first rows with it.
          pw.NewPage(freeSpace: 130),
          pw.SizedBox(height: 22),
          _heading('${i + 1}'.padLeft(2, '0'), part, f),
          pw.SizedBox(height: 9),
          _table(part, f),
        ],
        if (d.notes case (final title, final lines)) ...[
          // Whole on one page, never an empty box at the foot of another.
          pw.NewPage(freeSpace: 80 + 16.0 * lines.length),
          pw.SizedBox(height: 22),
          pw.Inseparable(child: _note(title, lines, f)),
        ],
      ],
    ),
  );
  return pdf.save();
}

pw.TextStyle _style(pw.Font font, double size, String ink, {double spread = 0, double? high}) =>
    pw.TextStyle(font: font, fontSize: size, color: _c(ink), letterSpacing: spread * size, lineSpacing: high ?? 2.4);

pw.Widget _mark(double size) {
  // M3 12h4l2-5 3 10 2.5-6 1.8 3H21, in a 24 box drawn at half the tile.
  const points = [(3.0, 12.0), (7.0, 12.0), (9.0, 7.0), (12.0, 17.0), (14.5, 11.0), (16.3, 14.0), (21.0, 14.0)];
  return pw.Container(
    width: size,
    height: size,
    decoration: pw.BoxDecoration(
      color: const PdfColor(1, 1, 1, .24),
      borderRadius: pw.BorderRadius.circular(size * .34),
      border: pw.Border.all(color: const PdfColor(1, 1, 1, .5), width: .7),
    ),
    child: pw.CustomPaint(
      size: PdfPoint(size, size),
      painter: (canvas, box) {
        final s = size / 2 / 24;
        // A page's own heights run upwards.
        double y(double v) => size - (size / 4 + v * s);
        canvas
          ..setStrokeColor(PdfColors.white)
          ..setLineWidth(size * .045)
          ..setLineCap(PdfLineCap.round)
          ..setLineJoin(PdfLineJoin.round)
          ..moveTo(size / 4 + points.first.$1 * s, y(points.first.$2));
        for (final (px, py) in points.skip(1)) {
          canvas.lineTo(size / 4 + px * s, y(py));
        }
        canvas.strokePath();
      },
    ),
  );
}

pw.Widget _cover(FileDocument d, _Faces f) => pw.Container(
  padding: const pw.EdgeInsets.all(30),
  decoration: pw.BoxDecoration(
    borderRadius: pw.BorderRadius.circular(34),
    gradient: pw.LinearGradient(
      begin: const pw.Alignment(-.2, 1),
      end: const pw.Alignment(.2, -1),
      colors: [_c('123A8C'), _c('2C63DE'), _c('5E93F2'), _c('9DBFF9')],
      stops: const [0, .42, .76, 1],
    ),
  ),
  child: pw.Column(
    crossAxisAlignment: pw.CrossAxisAlignment.stretch,
    children: [
      pw.Row(
        children: [
          _mark(31),
          pw.SizedBox(width: 11),
          pw.Column(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.Text('ATRIA', style: _style(f.wide, 13, 'FFFFFF', spread: .14)),
              pw.SizedBox(height: 2),
              pw.Text(d.strap.toUpperCase(), style: _style(f.semi, 7, 'FFFFFF', spread: .14)),
            ],
          ),
        ],
      ),
      pw.SizedBox(height: 22),
      pw.Row(
        children: [
          pw.Container(
            padding: const pw.EdgeInsets.symmetric(horizontal: 13, vertical: 6),
            decoration: pw.BoxDecoration(
              color: const PdfColor(1, 1, 1, .16),
              borderRadius: pw.BorderRadius.circular(10),
              border: pw.Border.all(color: const PdfColor(1, 1, 1, .34), width: .7),
            ),
            child: pw.Text(d.kicker.toUpperCase(), style: _style(f.bold, 7, 'FFFFFF', spread: .12)),
          ),
        ],
      ),
      pw.SizedBox(height: 16),
      pw.Text(d.title, style: _style(f.title, 24, 'FFFFFF', spread: -.02)),
      pw.SizedBox(height: 7),
      pw.Padding(
        padding: const pw.EdgeInsets.only(right: 70),
        child: pw.Text(d.line, style: _style(f.medium, 10.5, 'FFFFFF', high: 3.5)),
      ),
      pw.SizedBox(height: 20),
      pw.Container(
        padding: const pw.EdgeInsets.fromLTRB(17, 14, 17, 14),
        decoration: pw.BoxDecoration(color: const PdfColor(1, 1, 1, .92), borderRadius: pw.BorderRadius.circular(20)),
        child: pw.Row(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            for (final (label, value) in d.about)
              pw.Expanded(
                child: pw.Padding(
                  padding: const pw.EdgeInsets.only(right: 8),
                  child: pw.Column(
                    crossAxisAlignment: pw.CrossAxisAlignment.start,
                    children: [
                      pw.Text(label.toUpperCase(), style: _style(f.bold, 6.4, FileInk.muted, spread: .1)),
                      pw.SizedBox(height: 5),
                      pw.Text(value, style: _style(f.semi, 8.6, FileInk.ink)),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    ],
  ),
);

pw.Widget _tiles(List<FileTile> tiles, _Faces f) => pw.Row(
  children: [
    for (final (i, t) in tiles.indexed) ...[
      if (i > 0) pw.SizedBox(width: 10),
      pw.Expanded(
        child: pw.Container(
          padding: const pw.EdgeInsets.fromLTRB(13, 12, 8, 12),
          decoration: pw.BoxDecoration(
            color: _c(t.accent ? FileInk.p700 : FileInk.surface),
            borderRadius: pw.BorderRadius.circular(14),
            border: pw.Border.all(color: _c(t.accent ? FileInk.p700 : FileInk.hair), width: .7),
          ),
          child: pw.Column(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.Text(
                t.label.toUpperCase(),
                style: _style(f.bold, 6.4, t.accent ? 'DCE8FF' : FileInk.muted, spread: .1),
              ),
              pw.SizedBox(height: 6),
              pw.FittedBox(
                child: pw.Text(
                  cellWords(t.value, t.share ? FileKind.share : FileKind.count),
                  style: _style(f.title, 17, t.accent ? 'FFFFFF' : t.tone?.ink ?? FileInk.ink, spread: -.02),
                ),
              ),
            ],
          ),
        ),
      ),
    ],
  ],
);

pw.Widget _heading(String number, FilePart part, _Faces f) => pw.Column(
  crossAxisAlignment: pw.CrossAxisAlignment.start,
  children: [
    pw.Row(
      children: [
        pw.Container(
          padding: const pw.EdgeInsets.symmetric(horizontal: 7, vertical: 4.5),
          decoration: pw.BoxDecoration(color: _c(FileInk.p100), borderRadius: pw.BorderRadius.circular(7)),
          child: pw.Text(number, style: _style(f.codeBold, 9, FileInk.p600)),
        ),
        pw.SizedBox(width: 9),
        pw.Text(part.title, style: _style(f.title, 15, FileInk.ink, spread: -.015)),
      ],
    ),
    if (part.line != null) ...[
      pw.SizedBox(height: 6),
      pw.Text(part.line!, style: _style(f.medium, 8.6, FileInk.muted)),
    ],
  ],
);

/// Each column's share of the page, and never less than its longest word: a
/// time or a name is not broken in two. An identifier too long for that is.
List<double> _widths(FilePart part, List<int> shown, _Faces f) {
  const pad = 21.0;
  final columns = [for (final i in shown) part.columns[i]];
  final least = [
    for (final (n, c) in columns.indexed)
      min(
        _across * .3,
        part.rows.fold(
              f.longest(c.label.toUpperCase(), head: true),
              (most, row) => max(most, f.longest(cellWords(row[shown[n]], c.kind), code: c.kind == FileKind.code)),
            ) +
            pad,
      ),
  ];
  final needed = least.fold(0.0, (a, b) => a + b);
  if (needed >= _across) return [for (final w in least) w * _across / needed];
  // What is over the least goes round by the shares asked for.
  final held = <int>{};
  while (true) {
    final free = _across - held.fold(0.0, (a, i) => a + least[i]);
    final shares = [
      for (final (i, c) in columns.indexed)
        if (!held.contains(i)) c.wide,
    ].fold(0.0, (a, b) => a + b);
    double of(int i) => held.contains(i) ? least[i] : free * columns[i].wide / shares;
    final short = [
      for (var i = 0; i < columns.length; i++)
        if (!held.contains(i) && of(i) < least[i]) i,
    ];
    if (short.isEmpty) return [for (var i = 0; i < columns.length; i++) of(i)];
    held.addAll(short);
  }
}

pw.Widget _table(FilePart part, _Faces f) {
  final shown = part.read ?? [for (var i = 0; i < part.columns.length; i++) i];
  final columns = [for (final i in shown) part.columns[i]];
  const pad = pw.EdgeInsets.symmetric(horizontal: 10, vertical: 7);
  pw.Widget cell(Object? value, FileColumn column, bool first) {
    final words = cellWords(value, column.kind);
    final side = column.figure ? pw.Alignment.centerRight : pw.Alignment.centerLeft;
    if (value is FileMark) {
      return pw.Container(
        padding: const pw.EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        alignment: side,
        child: pw.Container(
          padding: const pw.EdgeInsets.symmetric(horizontal: 7, vertical: 3.5),
          decoration: pw.BoxDecoration(color: _c(value.tone.ground), borderRadius: pw.BorderRadius.circular(7)),
          child: pw.Text(words, style: _style(f.bold, 7, value.tone.ink)),
        ),
      );
    }
    return pw.Container(
      padding: pad,
      alignment: side,
      child: pw.Text(
        words,
        textAlign: column.figure ? pw.TextAlign.right : pw.TextAlign.left,
        style: column.kind == FileKind.code
            ? _style(f.code, 8, FileInk.p800)
            : _style(first ? f.semi : f.medium, 8.4, FileInk.ink),
      ),
    );
  }

  final hair = pw.BorderSide(color: _c(FileInk.hair), width: .7);
  if (part.rows.isEmpty) {
    return pw.Container(
      width: double.infinity,
      padding: const pw.EdgeInsets.all(13),
      decoration: pw.BoxDecoration(
        color: _c(FileInk.surface),
        borderRadius: pw.BorderRadius.circular(12),
        border: pw.Border.all(color: _c(FileInk.hair), width: .7),
      ),
      child: pw.Text(part.none, style: _style(f.medium, 8.4, FileInk.muted)),
    );
  }
  return pw.Table(
    columnWidths: {for (final (i, w) in _widths(part, shown, f).indexed) i: pw.FixedColumnWidth(w)},
    border: pw.TableBorder(
      left: hair,
      right: hair,
      top: hair,
      bottom: hair,
      horizontalInside: pw.BorderSide(color: _c(FileInk.hair2), width: .7),
    ),
    children: [
      pw.TableRow(
        repeat: true,
        decoration: pw.BoxDecoration(color: _c(FileInk.tint)),
        children: [
          for (final c in columns)
            pw.Container(
              padding: pad,
              alignment: c.figure ? pw.Alignment.centerRight : pw.Alignment.centerLeft,
              child: pw.Text(
                c.label.toUpperCase(),
                textAlign: c.figure ? pw.TextAlign.right : pw.TextAlign.left,
                style: _style(f.bold, 6.6, FileInk.muted, spread: .08),
              ),
            ),
        ],
      ),
      for (final row in part.rows)
        pw.TableRow(
          decoration: pw.BoxDecoration(color: _c(FileInk.surface)),
          verticalAlignment: pw.TableCellVerticalAlignment.middle,
          children: [for (final (i, at) in shown.indexed) cell(row[at], columns[i], i == 0)],
        ),
    ],
  );
}

pw.Widget _note(String title, List<String> lines, _Faces f) => pw.Container(
  width: double.infinity,
  padding: const pw.EdgeInsets.all(16),
  decoration: pw.BoxDecoration(
    color: _c('F7FAFF'),
    borderRadius: pw.BorderRadius.circular(17),
    border: pw.Border.all(color: _c(FileInk.hair), width: .7),
  ),
  child: pw.Column(
    crossAxisAlignment: pw.CrossAxisAlignment.start,
    children: [
      pw.Text(title, style: _style(f.bold, 9, FileInk.ink)),
      for (final line in lines) ...[pw.SizedBox(height: 5), pw.Text(line, style: _style(f.medium, 8.4, FileInk.ink2))],
    ],
  ),
);
