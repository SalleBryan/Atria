import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../config.dart';
import '../patient/week_times.dart' show CareAsk;
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import 'desk_notice_words.dart';
import 'register.dart' show dated;
import 'sends.dart';

/// The privacy notice read aloud at the desk (FR-PRV-01, ADR 0044; web:
/// DeskNotice.tsx). Somebody registered here never sees the sign-up form, so a
/// colleague reads them a short version in the language they know best, and
/// records what they say.

/// What they said to it. Later: they cannot answer now.
enum Said {
  agreed('AGREED', 'Yes'),
  refused('REFUSED', 'No'),
  later('LATER', 'Ask later');

  const Said(this.wire, this._words);
  final String wire;
  final String _words;
  String get words => tr(_words);
}

Map<String, String> get _languages => {'en': 'English', 'fr': 'Français', 'pcm': tr('Pidgin')};

/// What goes with an answer: the words that were read, and in what language.
Map<String, String> answered(Said said, String language) => {
  'answer': said.wire,
  'language': language,
  'version': deskNoticeWords[language]!.version,
};

/// The words, and what the person says to them.
class NoticeToRead extends StatelessWidget {
  const NoticeToRead({
    super.key,
    required this.child,
    required this.language,
    required this.onLanguage,
    required this.options,
    required this.said,
    required this.onSaid,
    this.wrong,
    this.means,
  });

  /// Under age: read to the parent or guardian who came along.
  final bool child;
  final String language;
  final ValueChanged<String> onLanguage;
  final List<Said> options;
  final Said? said;
  final ValueChanged<Said>? onSaid;
  final String? wrong;

  /// What the answer means, once there is one.
  final String? means;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final words = deskNoticeWords[language]!;
    final codes = _languages.keys.toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        CareTabs(labels: _languages.values.toList(), at: codes.indexOf(language), onPick: (i) => onLanguage(codes[i])),
        const SizedBox(height: 14),
        Semantics(
          localeForSubtree: Locale(language == 'pcm' ? 'en' : language),
          container: true,
          child: Container(
            padding: const EdgeInsets.fromLTRB(18, 18, 18, 18),
            decoration: BoxDecoration(color: look.ground, borderRadius: BorderRadius.circular(24)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final line in child ? words.child : words.own) ...[
                  Text(
                    line.replaceAll('{{hospital}}', AtriaConfig.hospital),
                    style: Words.body(look.title).copyWith(fontSize: 17, height: 1.5),
                  ),
                  const SizedBox(height: 12),
                ],
                Text(child ? words.childAsk : words.ownAsk, style: Words.name(look.title, weight: 700)),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        CareSaid('shield', tr('Draft wording. The hospital has not approved it yet.'), small: true),
        const SizedBox(height: 18),
        CareAsk(tr('What did they say?')),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final option in options)
              CareChoice(option.words, on: said == option, onTap: onSaid == null ? null : () => onSaid!(option)),
          ],
        ),
        if (wrong != null) ...[
          const SizedBox(height: 8),
          Semantics(liveRegion: true, child: Text(wrong!, style: Words.detail(look.bad, weight: 600))),
        ],
        if (means != null) ...[const SizedBox(height: 14), CareNotice(means!)],
      ],
    );
  }
}

/// Read to somebody already on the register: imported, urgent when they came,
/// or asked again. Returns what to say of it.
Future<String?> readNotice(
  BuildContext context,
  Api api, {
  required String id,
  required String name,
  required bool child,
}) => showCareSheet(
  context,
  builder: (_) => _NoticeSheet(api: api, id: id, name: name, child: child),
);

class _NoticeSheet extends StatefulWidget {
  const _NoticeSheet({required this.api, required this.id, required this.name, required this.child});
  final Api api;
  final String id;
  final String name;
  final bool child;

  @override
  State<_NoticeSheet> createState() => _NoticeSheetState();
}

class _NoticeSheetState extends State<_NoticeSheet> with Sends {
  String language = 'en';
  Said? said;
  bool asked = false;

  @override
  String? inOurWords(ApiError e) => e.detail?['rule'] == 'AGREED_ALREADY'
      ? tr('They agreed online or through a guardian already. Open the record again.')
      : null;

  Future<void> _save() async {
    if (said == null) {
      unawaited(HapticFeedback.heavyImpact());
      return setState(() => asked = true);
    }
    await send(() async {
      await widget.api.send(
        'PUT',
        '/patients/${Uri.encodeComponent(widget.id)}/privacy-notice',
        answered(said!, language),
      );
      return said == Said.agreed
          ? tr('Saved: {0} agrees.', [widget.name])
          : tr('Saved: {0} does not agree.', [widget.name]);
    }, nothing: tr('Nothing was saved.'));
  }

  @override
  Widget build(BuildContext context) => CareSheet(
    icon: 'shield',
    title: widget.child
        ? tr('Read aloud to whoever came with {0}', [widget.name])
        : tr('Read aloud to {0}', [widget.name]),
    line: tr('In the language they know best.'),
    held: busy,
    pills: [
      cancel(),
      CarePill(tr('Save their answer'), busy: busy, onTap: busy ? null : () => unawaited(_save())),
    ],
    children: [
      NoticeToRead(
        child: widget.child,
        language: language,
        onLanguage: (code) => setState(() => language = code),
        options: const [Said.agreed, Said.refused],
        said: said,
        onSaid: busy ? null : (answer) => setState(() => said = answer),
        wrong: asked && said == null ? tr('Choose what they said.') : null,
        means: said == Said.refused
            ? tr('Bookings already made stay, and an administrator can delete the record.')
            : null,
      ),
      ...wrong,
    ],
  );
}

/// Where the notice stands on a patient's record: what is left to do, or who
/// agreed and when.
class NoticePart extends StatelessWidget {
  const NoticePart({super.key, required this.standing, required this.keeps, required this.onRead});

  /// Null when nobody has read it to them yet.
  final Map<String, dynamic>? standing;

  /// Whether this colleague may read it out; everybody else sees where it stands.
  final bool keeps;
  final VoidCallback onRead;

  bool get _agreed => standing?['answer'] == 'AGREED';

  String get _about {
    final said = standing;
    if (said == null) {
      return keeps ? tr('Read it to them while they are here.') : tr('The front desk reads it to them.');
    }
    final at = DateTime.tryParse('${said['at'] ?? ''}');
    final date = at == null ? '' : dated(at);
    return switch (said['how']) {
      'ONLINE' => tr('Agreed online, {0}', [date]),
      'GUARDIAN' => tr('Agreed by their guardian, {0}', [date]),
      _ => said['askedBy'] == null ? tr('{0}, at the desk', [date]) : tr('{0}, read by {1}', [date, said['askedBy']]),
    };
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final open = !_agreed;
    return CareCard(
      color: open ? look.waitGround : null,
      lifted: !open,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CareSaid(
            open ? 'shield' : 'checkMark',
            standing == null
                ? tr('Privacy notice not read yet')
                : _agreed
                ? tr('Agreed to the privacy notice')
                : tr('Did not agree to the privacy notice'),
            ink: look.title,
            mark: open ? look.wait : look.good,
          ),
          const SizedBox(height: 4),
          Padding(
            padding: const EdgeInsets.only(left: 26),
            child: Text(
              [_about, if (standing != null && open) tr('An administrator can delete this record.')].join('\n'),
              style: Words.detail(look.detail),
            ),
          ),
          if (keeps && open) ...[
            const SizedBox(height: 14),
            CarePill(standing == null ? tr('Read it now') : tr('Read it again'), kind: PillKind.soft, onTap: onRead),
          ] else if (keeps && standing?['how'] == 'DESK')
            Align(
              alignment: Alignment.centerLeft,
              child: Padding(
                padding: const EdgeInsets.only(left: 20),
                child: CareLink(tr('They changed their mind'), onTap: onRead),
              ),
            ),
        ],
      ),
    );
  }
}
