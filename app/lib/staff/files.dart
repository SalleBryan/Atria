import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart' show Offset, Rect, WidgetsBinding;
import 'package:share_plus/share_plus.dart';

/// Typed text a spreadsheet would run as a formula is held as text; a figure
/// or a phone number is safe (web: utils/export/csv.ts).
String _held(String text) =>
    RegExp(r'^[=+\-@\t\r]').hasMatch(text) && !RegExp(r'^[+-]?[\d .,]+$').hasMatch(text) ? "'$text" : text;

String csvText(List<List<String>> rows) => rows
    .map(
      (row) => row
          .map(_held)
          .map((cell) => cell.contains(RegExp('[",\r\n]')) ? '"${cell.replaceAll('"', '""')}"' : cell)
          .join(','),
    )
    .join('\r\n');

/// "Atria Weekly report Internal Medicine 28 December to 3 January.csv".
String fileName(List<String> parts, String ending) {
  final name = [
    'Atria',
    ...parts,
  ].where((p) => p.trim().isNotEmpty).join(' ').replaceAll(RegExp(r'[\\/:*?"<>|]+'), '-');
  return '${name.replaceAll(RegExp(r'\s+'), ' ').trim()}.$ending';
}

/// Hands a table to whatever the phone keeps or sends files with. The mark at
/// its start is what lets Excel read the accents in a name. False where the
/// phone could not.
Future<bool> shareFile(String name, String csv) async {
  // An iPad opens its choices from a place on the screen: the middle of it.
  final view = WidgetsBinding.instance.platformDispatcher.views.first;
  final middle = (view.physicalSize / view.devicePixelRatio).center(Offset.zero);
  try {
    await SharePlus.instance.share(
      ShareParams(
        files: [XFile.fromData(utf8.encode(csv.startsWith('\uFEFF') ? csv : '\uFEFF$csv\r\n'), mimeType: 'text/csv')],
        fileNameOverrides: [name],
        sharePositionOrigin: Rect.fromCenter(center: middle, width: 1, height: 1),
      ),
    );
    return true;
  } on PlatformException {
    return false;
  } on MissingPluginException {
    return false;
  }
}
