import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../auth/session.dart';
import '../files/download.dart';
import '../patient/booking.dart' show failureText;
import '../patient/children.dart';
import '../patient/my_data.dart';
import '../staff/shown_top.dart' show ChoiceLine;
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';

/// A copy of what the hospital holds about a patient, or about a child they
/// look after, to keep (FR-PRV-03, ADR 0042; web: patient/MyData.tsx).
Future<void> getMyData(BuildContext context, Session session, Me me, ChildrenStore family) async {
  final asked = await showCareSheet<(FileFormat, Map<String, dynamic>)>(
    context,
    builder: (_) => _GetCopy(session: session, me: me, family: family),
  );
  if (asked == null || !context.mounted) return;
  await download(context, asked.$1, myDataFile(asked.$2));
}

class _GetCopy extends StatefulWidget {
  const _GetCopy({required this.session, required this.me, required this.family});
  final Session session;
  final Me me;
  final ChildrenStore family;

  @override
  State<_GetCopy> createState() => _GetCopyState();
}

class _GetCopyState extends State<_GetCopy> {
  late String whose = widget.me.patientProfileId!;
  FileFormat format = FileFormat.pdf;
  bool busy = false;
  String? failure;

  Future<void> _get() async {
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      final copy = await widget.session.api.send('POST', '/me/export', {'patientProfileId': whose});
      if (mounted) Navigator.of(context).pop((format, copy));
    } on ApiError catch (e) {
      if (!mounted) return;
      setState(() {
        busy = false;
        failure = failureText(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.family,
    builder: (context, _) => CareSheet(
      icon: 'download',
      title: tr('A copy of your data'),
      line: tr('Everything the hospital holds about you in Atria, as a file you keep.'),
      held: busy,
      pills: [
        CarePill(tr('Close'), kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
        CarePill(
          busy ? tr('Preparing') : tr('Download'),
          icon: busy ? null : 'download',
          busy: busy,
          onTap: busy ? null : () => unawaited(_get()),
        ),
      ],
      children: [
        // A child who has come of age has a record that is theirs alone.
        if (widget.family.under.isNotEmpty) ...[
          CareSelect<String>(
            label: tr('Whose data'),
            icon: 'users',
            value: whose,
            enabled: !busy,
            options: [
              (value: widget.me.patientProfileId!, label: tr('Mine'), hint: null),
              for (final c in widget.family.under) (value: c.id, label: c.name, hint: null),
            ],
            onPick: (id) => setState(() => whose = id),
          ),
          const SizedBox(height: 16),
        ],
        ChoiceLine<FileFormat>(
          'As',
          options: [for (final f in FileFormat.values) (f, f.label)],
          value: format,
          onPick: (f) => setState(() => format = f),
        ),
        const SizedBox(height: 8),
        Text(
          format == FileFormat.pdf ? tr('A document to read or print.') : tr('A workbook, to search and sort.'),
          style: Words.detail(context.look.detail),
        ),
        const SizedBox(height: 14),
        CareNotice(
          tr(
            'The file holds private health details. Keep it where only you can open it, '
            'and do not leave it on a shared phone.',
          ),
        ),
        const SizedBox(height: 10),
        CareNotice(tr('The hospital keeps a record that a copy was asked for.')),
        if (failure != null) ...[const SizedBox(height: 10), CareNotice(failure!, tone: CareTone.bad)],
      ],
    ),
  );
}
