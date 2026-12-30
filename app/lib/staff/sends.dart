import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import 'refusals.dart';

/// What a sheet that sends something does: hold while it is sent, then close with
/// what to say, or stay open and say why not.
mixin Sends<W extends StatefulWidget> on State<W> {
  bool busy = false;
  String? failure;

  /// A refusal this sheet has better words for than the shared ones.
  String? inOurWords(ApiError e) => null;

  Future<void> send(Future<String> Function() run, {String nothing = '', String? lost}) async {
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      final said = await run();
      if (mounted) Navigator.of(context).pop(said);
    } on ApiError catch (e) {
      if (!mounted) return;
      unawaited(HapticFeedback.heavyImpact());
      setState(() {
        busy = false;
        failure = e.outcomeUnknown && lost != null
            ? lost
            : [inOurWords(e) ?? staffFailure(e), if (nothing.isNotEmpty) nothing].join(' ');
      });
    }
  }

  CarePill cancel([String label = 'Cancel']) =>
      CarePill(tr(label), kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop());

  List<Widget> get wrong => [
    if (failure != null) ...[const SizedBox(height: 16), CareNotice(failure!, tone: CareTone.bad)],
  ];
}
