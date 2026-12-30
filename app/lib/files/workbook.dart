import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart';

import 'document.dart';

/// The document as an Excel workbook, one sheet a part, each a page of the
/// documents (web: export/sheet.ts): the blue banner, the details under it, the
/// figures, then the table with its tinted head. A sheet is written in Excel's
/// own format here, since it needs what the ready-made libraries leave out:
/// print setup, the running foot, bars in cells and panes that stay in view.
/// Every value is written as text or a number, so nothing typed can run as a
/// formula.
Uint8List workbookOf(FileDocument d) {
  final styles = _Styles();
  final sheets = [
    for (final (i, part) in d.parts.indexed) _sheet(d, part, i, styles),
    if (d.notes case (final title, final lines)) _notes(d, title, lines, styles),
  ];
  final names = <String>[];
  for (final wanted in [...d.parts.map((p) => p.title), if (d.notes != null) d.notes!.$1]) {
    final short = wanted.replaceAll(RegExp(r'[\\/*?:\[\]]'), ' ').trim();
    var name = short.length > 31 ? short.substring(0, 31).trim() : short;
    for (var n = 2; names.any((held) => held.toLowerCase() == name.toLowerCase()); n++) {
      final end = ' $n';
      name = '${short.substring(0, short.length.clamp(0, 31 - end.length))}$end';
    }
    names.add(name);
  }

  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packed = 'http://schemas.openxmlformats.org/package/2006';
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  final now = DateTime.now().toUtc().toIso8601String().split('.').first;
  final files = {
    '[Content_Types].xml':
        '<Types xmlns="$packed/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="$type.sheet.main+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="$type.styles+xml"/>'
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        '${[for (var i = 1; i <= sheets.length; i++) '<Override PartName="/xl/worksheets/sheet$i.xml" ContentType="$type.worksheet+xml"/>'].join()}'
        '</Types>',
    '_rels/.rels':
        '<Relationships xmlns="$packed/relationships">'
        '<Relationship Id="rId1" Type="$rel/officeDocument" Target="xl/workbook.xml"/>'
        '<Relationship Id="rId2" Type="$packed/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
        '</Relationships>',
    'docProps/core.xml':
        '<cp:coreProperties xmlns:cp="$packed/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" '
        'xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        '<dc:title>${_x(d.name)}</dc:title><dc:creator>Atria</dc:creator>'
        '<dcterms:created xsi:type="dcterms:W3CDTF">${now}Z</dcterms:created></cp:coreProperties>',
    'xl/workbook.xml':
        '<workbook xmlns="$main" xmlns:r="$rel"><sheets>'
        '${[for (final (i, name) in names.indexed) '<sheet name="${_x(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>'].join()}'
        '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
        '<Relationships xmlns="$packed/relationships">'
        '${[for (var i = 1; i <= sheets.length; i++) '<Relationship Id="rId$i" Type="$rel/worksheet" Target="worksheets/sheet$i.xml"/>'].join()}'
        '<Relationship Id="rId${sheets.length + 1}" Type="$rel/styles" Target="styles.xml"/></Relationships>',
    for (final (i, body) in sheets.indexed)
      'xl/worksheets/sheet${i + 1}.xml': '<worksheet xmlns="$main">$body</worksheet>',
    'xl/styles.xml': '<styleSheet xmlns="$main">$styles</styleSheet>',
  };
  final zip = Archive();
  for (final MapEntry(key: name, value: body) in files.entries) {
    zip.addFile(ArchiveFile.bytes(name, utf8.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n$body')));
  }
  return ZipEncoder().encodeBytes(zip);
}

/// Words made safe inside XML, without the characters it cannot hold at all.
String _x(String text) => text
    .replaceAll(RegExp('[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]'), '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

String _col(int n) => n < 26 ? String.fromCharCode(65 + n) : '${_col(n ~/ 26 - 1)}${String.fromCharCode(65 + n % 26)}';

String _font(double size, String ink, {bool bold = false, String name = 'Plus Jakarta Sans', String tag = 'name'}) =>
    '${bold ? '<b/>' : ''}<sz val="$size"/><color rgb="FF$ink"/><$tag val="$name"/><family val="2"/>';

/// The looks a workbook's cells take, each kept once.
class _Styles {
  final _fonts = <String>[_font(10, FileInk.ink)];
  final _fills = <String>['<patternFill patternType="none"/>', '<patternFill patternType="gray125"/>'];
  final _borders = <String>['<left/><right/><top/><bottom/><diagonal/>'];
  final _looks = <String>['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];

  static int _at(List<String> held, String one) {
    final at = held.indexOf(one);
    if (at >= 0) return at;
    held.add(one);
    return held.length - 1;
  }

  final _known = <String, int>{};

  int of({
    String? font,
    String fill = FileInk.ground,
    String edges = '',
    int number = 0,
    String side = 'left',
    String stand = 'center',
    bool wrap = false,
    int indent = 1,
  }) => _known.putIfAbsent('$font|$fill|$edges|$number|$side|$stand|$wrap|$indent', () {
    String line(String name, String key) {
      final found = RegExp('$key([0-9A-F]{6})').firstMatch(edges)?.group(1);
      return found == null ? '<$name/>' : '<$name style="thin"><color rgb="FF$found"/></$name>';
    }

    final f = _at(_fonts, font ?? _fonts.first);
    final g = _at(
      _fills,
      '<patternFill patternType="solid"><fgColor rgb="FF$fill"/><bgColor indexed="64"/></patternFill>',
    );
    final b = _at(
      _borders,
      '${line('left', 'L')}${line('right', 'R')}${line('top', 'T')}${line('bottom', 'B')}<diagonal/>',
    );
    return _at(
      _looks,
      '<xf numFmtId="$number" fontId="$f" fillId="$g" borderId="$b" xfId="0" applyNumberFormat="1" applyFont="1" '
      'applyFill="1" applyBorder="1" applyAlignment="1">'
      '<alignment horizontal="$side" vertical="$stand"${wrap ? ' wrapText="1"' : ''}${indent > 0 ? ' indent="$indent"' : ''}/></xf>',
    );
  });

  @override
  String toString() {
    String all(String tag, String each, List<String> held) =>
        '<$tag count="${held.length}">${held.map((h) => '<$each>$h</$each>').join()}</$tag>';
    return '${all('fonts', 'font', _fonts)}${all('fills', 'fill', _fills)}${all('borders', 'border', _borders)}'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="${_looks.length}">${_looks.join()}</cellXfs>'
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>';
  }
}

/// One sheet, written from the top down. Column A and the last are its margins.
class _Page {
  _Page(this.d, this.styles, this.widths) : ground = styles.of(indent: 0);
  final FileDocument d;
  final _Styles styles;
  final List<double> widths;
  final int ground;
  final rows = StringBuffer();
  final joined = <String>[];
  var row = 1;

  static String cell(int column, int row, Object? value, int style) {
    final at = '${_col(column)}$row';
    return switch (value) {
      null || '' => '<c r="$at" s="$style"/>',
      final num n => '<c r="$at" s="$style"><v>$n</v></c>',
      final _Rich rich => '<c r="$at" s="$style" t="inlineStr"><is>$rich</is></c>',
      _ => '<c r="$at" s="$style" t="inlineStr"><is><t xml:space="preserve">${_x('$value')}</t></is></c>',
    };
  }

  /// A row's cells from column B, with the margins either side of them.
  void line(double height, [List<(Object?, int)> cells = const []]) {
    rows.write(
      '<row r="$row" ht="$height" customHeight="1" s="$ground" customFormat="1">${cell(0, row, null, ground)}',
    );
    for (final (i, (value, style)) in cells.indexed) {
      rows.write(cell(i + 1, row, value, style));
    }
    rows.write('</row>');
    row += 1;
  }

  void across(double height, Object? value, int style, {int tall = 1}) {
    final top = row;
    final others = [for (var i = 1; i < widths.length; i++) (null, style)];
    line(height, [(value, style), ...others]);
    for (var i = 1; i < tall; i++) {
      line(height, [(null, style), ...others]);
    }
    joined.add('B$top:${_col(widths.length)}${row - 1}');
  }

  void banner() {
    line(14);
    across(
      26,
      _Rich([
        ('ATRIA', _font(11, 'FFFFFF', bold: true, tag: 'rFont')),
        ('   HEALTHCARE APPOINTMENTS\n', _font(7.5, 'DCE8FF', bold: true, tag: 'rFont')),
        ('${d.title}\n', _font(18, 'FFFFFF', bold: true, tag: 'rFont')),
        (d.kicker.toUpperCase(), _font(8.5, 'DCE8FF', bold: true, tag: 'rFont')),
      ]),
      styles.of(fill: FileInk.p800, wrap: true),
      tall: 3,
    );
    final span = widths.fold(0.0, (a, b) => a + b);
    final long = d.about.fold(0, (a, b) => a + b.$1.length + b.$2.length + 8);
    across(
      long * 1.05 > span ? 46 : 30,
      _Rich([
        for (final (i, (label, value)) in d.about.indexed) ...[
          ('${i > 0 ? '      ' : ''}${label.toUpperCase()}  ', _font(7.5, FileInk.muted, bold: true, tag: 'rFont')),
          (value, _font(10, FileInk.ink, bold: true, tag: 'rFont')),
        ],
      ]),
      styles.of(fill: FileInk.surface, edges: 'B${FileInk.hair}', wrap: true),
    );
    line(14);
  }

  void heading(String number, String title, String? sub) {
    line(24, [
      (
        _Rich([
          ('$number   ', _font(11, FileInk.p600, bold: true, name: 'IBM Plex Mono', tag: 'rFont')),
          (title, _font(14, FileInk.ink, bold: true, tag: 'rFont')),
        ]),
        styles.of(indent: 0),
      ),
    ]);
    if (sub != null) line(16, [(sub, styles.of(font: _font(9, FileInk.muted), indent: 0))]);
    line(6);
  }

  String close({int? hold, String after = '', String rules = ''}) {
    final columns = StringBuffer('<cols><col min="1" max="1" width="3" style="$ground" customWidth="1"/>');
    for (final (i, wide) in widths.indexed) {
      columns.write('<col min="${i + 2}" max="${i + 2}" width="$wide" style="$ground" customWidth="1"/>');
    }
    final last = widths.length + 2;
    columns.write('<col min="$last" max="$last" width="3" style="$ground" customWidth="1"/>');
    columns.write('<col min="${last + 1}" max="${last + 14}" width="9" style="$ground" customWidth="1"/></cols>');
    final kept = hold == null
        ? ''
        : '<pane ySplit="$hold" topLeftCell="A${hold + 1}" activePane="bottomLeft" state="frozen"/>';
    return '<sheetPr><tabColor rgb="FF${FileInk.p700}"/><pageSetUpPr fitToPage="1"/></sheetPr>'
        '<sheetViews><sheetView showGridLines="0" workbookViewId="0">$kept</sheetView></sheetViews>'
        '<sheetFormatPr defaultRowHeight="15"/>$columns<sheetData>$rows</sheetData>$after'
        '<mergeCells count="${joined.length}">${joined.map((m) => '<mergeCell ref="$m"/>').join()}</mergeCells>$rules'
        '<printOptions horizontalCentered="1"/>'
        '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.2" footer="0.3"/>'
        '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
        '<headerFooter><oddFooter>${_x('&L&8${d.code.replaceAll('&', '&&')}&R&8Page &P of &N')}</oddFooter></headerFooter>';
  }
}

/// Words in more than one look inside a cell.
class _Rich {
  _Rich(this.runs);
  final List<(String, String)> runs;

  @override
  String toString() => runs
      // Inside a run Excel wants the face first, and "family" is not one of its words.
      .map((r) => '<r><rPr>${r.$2}</rPr><t xml:space="preserve">${_x(r.$1)}</t></r>')
      .join();
}

String _sheet(FileDocument d, FilePart part, int at, _Styles s) {
  final columns = part.columns;
  final tiles = at == 0 ? d.tiles : const <FileTile>[];
  // In characters, as Excel measures: what fits its longest words, within reason.
  double wide(int i) {
    var most = columns[i].label.length + 4;
    for (final row in part.rows.take(400)) {
      final long = cellWords(row[i], columns[i].kind).length + 3;
      if (long > most) most = long;
    }
    return most.clamp(14, 44).toDouble();
  }

  final widths = [
    for (var i = 0; i < columns.length; i++) wide(i),
    for (var i = columns.length; i < tiles.length; i++) 16.0,
  ];
  // A narrow table still leaves the banner room for its words.
  final total = widths.fold(0.0, (a, b) => a + b);
  if (total < 64) widths[0] += 64 - total;

  final page = _Page(d, s, widths)..banner();
  if (tiles.isNotEmpty) {
    String edge(FileTile t) => t.accent ? FileInk.p700 : FileInk.hair;
    String under(FileTile t) => t.accent ? FileInk.p700 : FileInk.surface;
    page
      ..line(22, [
        for (final t in tiles)
          (
            t.label.toUpperCase(),
            s.of(
              font: _font(7.5, t.accent ? 'DCE8FF' : FileInk.muted, bold: true),
              fill: under(t),
              edges: 'T${edge(t)}L${FileInk.hair}R${FileInk.hair}',
              stand: 'bottom',
            ),
          ),
      ])
      ..line(34, [
        for (final t in tiles)
          (
            t.value,
            s.of(
              font: _font(20, t.accent ? 'FFFFFF' : t.tone?.ink ?? FileInk.ink, bold: true),
              fill: under(t),
              edges: 'B${edge(t)}L${FileInk.hair}R${FileInk.hair}',
              number: t.share ? 9 : 3,
            ),
          ),
      ])
      ..line(16);
  }
  page.heading('${at + 1}'.padLeft(2, '0'), part.title, part.line);

  final head = page.row;
  String sides(int i) => [if (i == 0) 'L${FileInk.hair}', if (i == columns.length - 1) 'R${FileInk.hair}'].join();
  page.line(24, [
    for (final (i, c) in columns.indexed)
      (
        c.label.toUpperCase(),
        s.of(
          font: _font(8, FileInk.muted, bold: true),
          fill: FileInk.tint,
          edges: 'T${FileInk.hair}B${FileInk.hair}${sides(i)}',
          side: c.figure ? 'right' : 'left',
        ),
      ),
  ]);
  if (part.rows.isEmpty) {
    page.line(24, [
      for (var i = 0; i < columns.length; i++)
        (
          i == 0 ? part.none : null,
          s.of(font: _font(10, FileInk.muted), fill: FileInk.surface, edges: 'B${FileInk.hair}${sides(i)}'),
        ),
    ]);
  }
  for (final (r, row) in part.rows.indexed) {
    final under = 'B${r == part.rows.length - 1 ? FileInk.hair : FileInk.hair2}';
    var lines = 1;
    final cells = [
      for (final (i, c) in columns.indexed)
        () {
          final value = row[i];
          final words = cellWords(value, c.kind);
          if (!c.figure) {
            final needs = (words.length * 1.1 / widths[i]).ceil();
            if (needs > lines) lines = needs;
          }
          if (value is FileMark) {
            return (
              value.text as Object?,
              s.of(
                font: _font(9.5, value.tone.ink, bold: true),
                fill: value.tone.ground,
                edges: '$under${sides(i)}',
                side: c.figure ? 'right' : 'left',
              ),
            );
          }
          return (
            value,
            s.of(
              font: c.kind == FileKind.code
                  ? _font(9.5, FileInk.p800, name: 'IBM Plex Mono')
                  : _font(10, FileInk.ink, bold: i == 0),
              fill: FileInk.surface,
              edges: '$under${sides(i)}',
              number: value is! num
                  ? 0
                  : c.kind == FileKind.share
                  ? 9
                  : 3,
              side: c.figure ? 'right' : 'left',
              wrap: !c.figure,
            ),
          );
        }(),
    ];
    page.line(7 + 14.0 * lines.clamp(1, 8), cells);
  }
  final end = page.row - 1;
  final whole = part.rows.length > 1;
  return page.close(
    hold: head,
    after: whole ? '<autoFilter ref="B$head:${_col(columns.length)}$end"/>' : '',
    rules: [
      if (part.rows.isNotEmpty)
        for (final (i, c) in columns.indexed)
          if (c.kind == FileKind.share)
            '<conditionalFormatting sqref="${_col(i + 1)}${head + 1}:${_col(i + 1)}$end">'
                '<cfRule type="dataBar" priority="${i + 1}"><dataBar minLength="0" maxLength="100">'
                '<cfvo type="num" val="0"/><cfvo type="num" val="1"/><color rgb="FF${FileInk.p200}"/>'
                '</dataBar></cfRule></conditionalFormatting>',
    ].join(),
  );
}

String _notes(FileDocument d, String title, List<String> lines, _Styles s) {
  final page = _Page(d, s, [90])
    ..banner()
    ..heading('${d.parts.length + 1}'.padLeft(2, '0'), title, null);
  final look = s.of(font: _font(10, FileInk.ink2), fill: FileInk.surface, edges: 'B${FileInk.hair2}', wrap: true);
  for (final line in lines) {
    page.line(7 + 14.0 * (line.length / 82).ceil().clamp(1, 6), [(line, look)]);
  }
  return page.close();
}
