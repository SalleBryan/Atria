import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../config.dart';
import '../patient/data.dart' show ClinicClock;
import '../theme/look.dart';
import '../theme/tokens.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;

/// The terms and the privacy notice (FR-PRV-01), read inside the app. Every
/// word is the web's own file (web/src/i18n/locales/en/legal.json), which a
/// test holds this copy to. A passage nobody has settled is a `gap` there, and
/// is shown as one.
class LegalScreen extends StatefulWidget {
  const LegalScreen({super.key, this.privacy = false});
  final bool privacy;

  @override
  State<LegalScreen> createState() => _LegalScreenState();
}

class _LegalScreenState extends State<LegalScreen> {
  late bool privacy = widget.privacy;
  Map<String, dynamic>? words;
  final open = <String>{};

  @override
  void initState() {
    super.initState();
    unawaited(
      rootBundle.load('assets/legal/en.json').then((bytes) {
        final text = utf8.decode(Uint8List.sublistView(bytes));
        final filled = text.replaceAll(
          '{{hospital}}',
          jsonEncode(AtriaConfig.hospital).replaceAll(RegExp(r'^"|"$'), ''),
        );
        if (mounted) setState(() => words = jsonDecode(filled) as Map<String, dynamic>);
      }),
    );
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final all = words;
    final side = context.isTablet ? 28.0 : 16.0;
    return CarePage(
      top: CareTop(
        tr('Terms and privacy'),
        back: tr('Back'),
        onBack: () => context.canPop() ? context.pop() : context.go('/'),
      ),
      child: all == null
          ? CareLoading(tr('Loading the text'))
          : ListView(
              padding: EdgeInsets.fromLTRB(side, 0, side, 28 + MediaQuery.paddingOf(context).bottom),
              children: [
                CareTabs(
                  labels: ['${all['tabs']['terms']}', '${all['tabs']['privacy']}'],
                  at: privacy ? 1 : 0,
                  onPick: (at) => setState(() {
                    privacy = at == 1;
                    open.clear();
                  }),
                ),
                const SizedBox(height: 16),
                ..._document(look, all, all[privacy ? 'privacy' : 'terms'] as Map<String, dynamic>),
              ],
            ),
    );
  }

  List<Widget> _document(Look look, Map<String, dynamic> all, Map<String, dynamic> doc) => [
    Rise(
      key: ValueKey('head-$privacy'),
      child: CareCard(
        color: look.waitGround,
        lifted: false,
        child: CareSaid(
          'alert',
          '${all['draftTitle']}. ${all['draftBody']}',
          ink: look.title,
          mark: look.wait,
          small: true,
        ),
      ),
    ),
    if (Reading.language != Language.en) ...[
      const SizedBox(height: 14),
      CareSaid('info', tr('This text is only in English for now.')),
    ],
    const SizedBox(height: 14),
    Rise(
      key: ValueKey('short-$privacy'),
      index: 1,
      child: CareCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('${doc['title']}', style: Words.heading(look.title)),
            const SizedBox(height: 4),
            Text(
              tr('Version {0}, {1}', [
                doc['version'],
                ClinicClock.long(DateTime.parse('${doc['date']}T12:00:00Z')).split(',').first,
              ]),
              style: Words.detail(look.detail),
            ),
            const SizedBox(height: 16),
            Text('${all['inShort']}', style: Words.name(look.title)),
            for (final point in (doc['summary'] as List).cast<String>()) ...[
              const SizedBox(height: 10),
              CareSaid('checkMark', point, ink: look.title, mark: look.nextInk),
            ],
          ],
        ),
      ),
    ),
    for (final section in (doc['sections'] as List).cast<Map<String, dynamic>>()) ...[
      const SizedBox(height: 10),
      _Section(
        title: '${section['title']}',
        blocks: (section['blocks'] as List).cast<Map<String, dynamic>>(),
        gap: '${all['gapLabel']}',
        open: open.contains(section['id']),
        onTap: () => setState(() {
          if (!open.remove(section['id'])) open.add('${section['id']}');
        }),
      ),
    ],
  ];
}

/// One part of the document: its name, which opens it.
class _Section extends StatelessWidget {
  const _Section({
    required this.title,
    required this.blocks,
    required this.gap,
    required this.open,
    required this.onTap,
  });
  final String title;
  final List<Map<String, dynamic>> blocks;
  final String gap;
  final bool open;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      padding: EdgeInsets.zero,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            expanded: open,
            child: Pressable(
              onTap: onTap,
              radius: 28,
              scale: .985,
              ink: look.next,
              semanticLabel: title,
              builder: (context, _) => Padding(
                padding: const EdgeInsets.fromLTRB(20, 18, 16, 18),
                child: Row(
                  children: [
                    Expanded(child: Text(title, style: Words.name(look.title))),
                    const SizedBox(width: 12),
                    AnimatedRotation(
                      turns: open ? .25 : 0,
                      duration: AtriaMotion.spatialFastDuration,
                      curve: AtriaMotion.spatialFast,
                      child: AtriaIcon('chevronRight', size: 18, color: look.detail),
                    ),
                  ],
                ),
              ),
            ),
          ),
          AnimatedSize(
            duration: AtriaMotion.effectsDefaultDuration,
            curve: AtriaMotion.effects,
            alignment: Alignment.topCenter,
            child: !open
                ? const SizedBox(width: double.infinity)
                : Padding(
                    padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (final (i, block) in blocks.indexed) ...[
                          if (i > 0) const SizedBox(height: 12),
                          _block(look, block),
                        ],
                      ],
                    ),
                  ),
          ),
        ],
      ),
    );
  }

  Widget _block(Look look, Map<String, dynamic> block) {
    if (block['p'] case final String text) return Text(text, style: Words.body(look.title));
    if (block['list'] case final List<dynamic> items) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (i, item) in items.indexed) ...[
            if (i > 0) const SizedBox(height: 8),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 8, right: 12),
                  child: DecoratedBox(
                    decoration: BoxDecoration(color: look.light, shape: BoxShape.circle),
                    child: const SizedBox.square(dimension: 6),
                  ),
                ),
                Expanded(child: Text('$item', style: Words.body(look.title))),
              ],
            ),
          ],
        ],
      );
    }
    if (block['rows'] case final List<dynamic> rows) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (i, row) in rows.cast<Map<String, dynamic>>().indexed) ...[
            if (i > 0) const SizedBox(height: 12),
            Text('${row['name']}', style: Words.body(look.title, weight: 700)),
            const SizedBox(height: 2),
            Text('${row['text']}', style: Words.body(look.detail)),
          ],
        ],
      );
    }
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: look.waitGround, borderRadius: BorderRadius.circular(18)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(gap, style: Words.detail(look.wait, weight: 700)),
          const SizedBox(height: 2),
          Text('${block['gap']}', style: Words.detail(look.title)),
        ],
      ),
    );
  }
}
