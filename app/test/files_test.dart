import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:archive/archive.dart';
import 'package:atria/demo/mock_api.dart';
import 'package:atria/files/document.dart';
import 'package:atria/files/pdf.dart';
import 'package:atria/files/workbook.dart';
import 'package:atria/staff/payment_rules.dart';
import 'package:atria/staff/report_rules.dart';
import 'package:atria/staff/staff_files.dart';
import 'package:flutter_test/flutter_test.dart';

final faces = {for (final name in fileFaces) name: File('assets/files/$name.ttf').readAsBytesSync()};

/// Keeps the file to look at, when asked to (ATRIA_SHOTS).
void keep(String name, Uint8List bytes) {
  final folder = Platform.environment['ATRIA_SHOTS'];
  if (folder != null) File('$folder/$name').writeAsBytesSync(bytes);
}

Map<String, String> opened(Uint8List book) => {
  for (final f in ZipDecoder().decodeBytes(book)) f.name: utf8.decode(f.content),
};

void main() {
  final hospital = MockHospital();
  final audit = auditFile(hospital.auditExport(const {}), unit: 'General Outpatient');
  final report = reportFile(
    Report(
      hospital.answer('GET', '/clinics/u-rhb-opd/report?week=2026-12-28&before=2026-12-21', null, patientSide: false),
    ),
    title: 'Weekly report',
    period: '28 December to 3 January 2026',
    unit: 'General Outpatient',
  );

  final takings = takingsFile(
    Takings(
      hospital.answer(
        'GET',
        '/payments/taken?from=2020-01-01&to=2100-01-01',
        null,
        patientSide: false,
        staffRoles: const ['RECEPTIONIST'],
        clinicId: 'u-rhb-medicine',
      ),
    ),
    unit: 'Internal Medicine',
    unitOf: (_) => 'Internal Medicine',
  );

  test('a PDF is made of a report, of what was taken and of a long log', () async {
    for (final (name, file) in [('report', report), ('takings', takings), ('audit', audit)]) {
      final bytes = await pdfOf(file, faces);
      expect(ascii.decode(bytes.sublist(0, 5)), '%PDF-');
      keep('$name.pdf', bytes);
    }
  });

  test('a workbook has a sheet for each part, with its numbers as numbers', () {
    final bytes = workbookOf(report);
    keep('report.xlsx', bytes);
    keep('audit.xlsx', workbookOf(audit));
    final parts = opened(bytes);
    expect(parts.keys.where((k) => k.startsWith('xl/worksheets/')).length, report.parts.length);
    expect(parts['xl/workbook.xml'], contains('name="How visits ended"'));
    expect(parts['xl/worksheets/sheet1.xml'], contains('<v>${report.parts.first.rows.first[1]}</v>'));
  });

  test('the payments name each visit by reference, never the patient', () {
    final bytes = workbookOf(takings);
    keep('takings.xlsx', bytes);
    final all = opened(bytes).values.join();
    expect(takings.parts.last.rows, isNotEmpty);
    expect(all, contains('APT-'));
    for (final p in hospital.patients.values) {
      expect(all, isNot(contains('${p['givenName']} ${p['familyName']}')));
    }
  });

  test('typed text is only ever text, whatever it starts with or holds', () {
    final book = opened(
      workbookOf(
        FileDocument(
          name: 'x',
          code: 'x',
          kicker: 'x',
          title: 'A & B <c>',
          line: '',
          about: [('Made', 'now')],
          parts: [
            FilePart(
              'Notes: a/b',
              columns: [FileColumn('Reason', 1)],
              rows: [
                ['=HYPERLINK("x")\u0001'],
              ],
              none: '',
            ),
            FilePart('Notes: a/b', columns: [FileColumn('Reason', 1)], rows: [], none: 'Nothing here.'),
          ],
        ),
      ),
    );
    final sheet = book['xl/worksheets/sheet1.xml']!;
    expect(sheet, contains('<t xml:space="preserve">=HYPERLINK(&quot;x&quot;)</t>'));
    expect(sheet, isNot(contains('<f>')));
    expect(sheet, contains('A &amp; B &lt;c&gt;'));
    expect(book['xl/workbook.xml'], allOf(contains('name="Notes  a b"'), contains('name="Notes  a b 2"')));
    expect(book['xl/worksheets/sheet2.xml'], contains('Nothing here.'));
  });

  test('a name holds nothing a phone refuses', () {
    expect(fileName(['Weekly report', 'Ear/Nose', null, '1 to 7']), 'Atria Weekly report Ear-Nose 1 to 7');
  });
}
