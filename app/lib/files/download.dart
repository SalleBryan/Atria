import 'dart:io';
import 'dart:isolate';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';

import '../l10n/words.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart' show say, sayOn;
import 'document.dart';
import 'pdf.dart';
import 'workbook.dart';

/// The two files Atria gives, and no other.
enum FileFormat {
  pdf('PDF', 'pdf', 'application/pdf'),
  excel('Excel', 'xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

  const FileFormat(this._label, this.ending, this.mime);
  final String _label;
  String get label => tr(_label);
  final String ending;
  final String mime;
}

/// The phone's own Downloads folder (android: MainActivity.kt).
const fileChannel = MethodChannel('cm.atria/files');

/// Asks which of the two files is wanted.
Future<FileFormat?> askFormat(
  BuildContext context, {
  required String title,
  String line = 'It is saved in your downloads.',
  String pdf = 'To read or print',
  String excel = 'To count, search and sort',
}) => showCareSheet<FileFormat>(
  context,
  builder: (sheet) => CareSheet(
    icon: 'download',
    title: title,
    line: tr(line),
    pills: [CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
    children: [
      for (final (i, (format, hint)) in [(FileFormat.pdf, tr(pdf)), (FileFormat.excel, tr(excel))].indexed) ...[
        if (i > 0) const SizedBox(height: 10),
        CareRow(
          icon: 'download',
          title: format.label,
          detail: hint,
          fill: sheet.look.ground,
          onTap: () => Navigator.of(sheet).pop(format),
        ),
      ],
    ],
  ),
);

/// The file itself. Both are made away from the screen, which stays smooth.
Future<Uint8List> makeFile(FileFormat format, FileDocument document) async {
  if (format == FileFormat.excel) return Isolate.run(() => workbookOf(document));
  final faces = <String, Uint8List>{};
  for (final name in fileFaces) {
    faces[name] = (await rootBundle.load('assets/files/$name.ttf')).buffer.asUint8List();
  }
  return Isolate.run(() => pdfOf(document, faces));
}

/// Makes the file and saves it, then says where it is and offers to open it.
/// True once the phone has it.
Future<bool> download(BuildContext context, FileFormat format, FileDocument document) async {
  final failed = tr('The file could not be made. Try again.');
  final messenger = ScaffoldMessenger.of(context);
  try {
    final bytes = await makeFile(format, document);
    final name = '${document.name}.${format.ending}';
    if (Platform.isIOS) {
      // An iPhone has no downloads folder an app may write to: its own sheet
      // holds "Save to Files".
      final view = WidgetsBinding.instance.platformDispatcher.views.first;
      final middle = (view.physicalSize / view.devicePixelRatio).center(Offset.zero);
      final kept = await SharePlus.instance.share(
        ShareParams(
          files: [XFile.fromData(bytes, mimeType: format.mime)],
          fileNameOverrides: [name],
          sharePositionOrigin: Rect.fromCenter(center: middle, width: 1, height: 1),
        ),
      );
      return kept.status == ShareResultStatus.success;
    }
    final place = await fileChannel.invokeMethod<String>('save', {'name': name, 'mime': format.mime, 'bytes': bytes});
    // Nothing is said when the person closed the phone's own "Save as".
    if (place == null) return false;
    sayOn(
      messenger,
      tr('Saved in your downloads.'),
      action: tr('Open'),
      onAction: () async {
        final opened = await fileChannel.invokeMethod<bool>('open', {'place': place, 'mime': format.mime});
        if (opened != true) sayOn(messenger, tr('No app on this phone opens it. It is in your downloads.'));
      },
    );
    return true;
  } on Exception {
    if (context.mounted) say(context, failed);
    return false;
  }
}
