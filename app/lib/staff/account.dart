import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../auth/session.dart';
import '../config.dart';
import '../patient/data.dart';
import '../screens/account.dart' show AccountFact, AccountWho, bornLine;
import '../screens/look_sheet.dart';
import '../screens/account_changes.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';

/// The parts of a staff member's account (web: StaffAccount.tsx): their own
/// details, which they change, and their role and unit, which an administrator sets.
enum StaffAccountSection {
  details('Personal details', 'Your name, mobile and date of birth', 'user'),
  role('Role and unit', 'What you can open, and where you work', 'building');

  const StaffAccountSection(this._title, this._about, this.icon);
  final String _title;
  String get title => tr(_title);
  final String _about;
  String get about => tr(_about);
  final String icon;

  static StaffAccountSection? named(String? name) => values.where((s) => s.name == name).firstOrNull;
}

/// A staff member's account: a list on a phone, each part a page of its own;
/// on a tablet the list and the open part beside it.
class StaffAccountScreen extends StatelessWidget {
  const StaffAccountScreen({super.key, required this.session, required this.store, this.open});
  final Session session;
  final StaffStore store;
  final StaffAccountSection? open;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: session,
    builder: (context, _) {
      final state = session.state;
      if (state is! SignedIn) return const SizedBox.shrink();
      if (!context.isTablet) return _list(context, state.me, null);
      final shown = open ?? StaffAccountSection.details;
      return LayoutBuilder(
        builder: (context, box) => Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(width: (box.maxWidth * .42).clamp(290.0, 380.0), child: _list(context, state.me, shown)),
            Expanded(
              child: ListView(
                key: ValueKey(shown),
                padding: const EdgeInsets.fromLTRB(4, 20, 24, 40),
                children: [
                  Padding(
                    padding: const EdgeInsets.only(left: 4, bottom: 14),
                    child: Semantics(header: true, child: Text(shown.title, style: Words.title(context.look.title))),
                  ),
                  StaffAccountPart(part: shown, session: session, store: store),
                ],
              ),
            ),
          ],
        ),
      );
    },
  );

  Widget _list(BuildContext context, Me me, StaffAccountSection? shown) {
    final look = context.look;
    final tablet = context.isTablet;
    final side = tablet ? 18.0 : 16.0;
    final rows = <Widget>[
      for (final part in StaffAccountSection.values)
        CareRow(
          icon: part.icon,
          title: part.title,
          detail: part.about,
          on: part == shown ? look.nextInk : null,
          onTap: () => context.go(tablet ? '/console/account?section=${part.name}' : '/console/account/${part.name}'),
        ),
      const LanguageRow(),
      const ThemeRow(),
      CareRow(icon: 'shield', title: tr('Terms and privacy'), onTap: () => unawaited(context.push('/legal'))),
      CareRow(icon: 'signOut', title: tr('Sign out'), onTap: () => unawaited(askSignOut(context, session))),
    ];
    return ListView(
      padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 18, side, tablet ? 40 : 120),
      children: [
        Rise(
          child: AccountWho(me: me, kind: roleLabel[roleOf(me)]!),
        ),
        const SizedBox(height: 14),
        for (final (i, row) in rows.indexed) ...[Rise(index: 1 + i ~/ 2, child: row), const SizedBox(height: 10)],
        const SizedBox(height: 8),
        Text('Atria 1.0.0 · ${AtriaConfig.hospital}', textAlign: TextAlign.center, style: Words.small(look.detail)),
      ],
    );
  }
}

/// One part of the account on a page of its own, on a phone.
class StaffAccountPartScreen extends StatelessWidget {
  const StaffAccountPartScreen({super.key, required this.part, required this.session, required this.store});
  final StaffAccountSection part;
  final Session session;
  final StaffStore store;

  @override
  Widget build(BuildContext context) => CarePage(
    top: CareTop(
      part.title,
      back: tr('Back to your account'),
      onBack: () => context.canPop() ? context.pop() : context.go('/console/account'),
    ),
    child: ListView(
      padding: EdgeInsets.fromLTRB(16, 4, 16, 28 + MediaQuery.paddingOf(context).bottom),
      children: [StaffAccountPart(part: part, session: session, store: store)],
    ),
  );
}

class StaffAccountPart extends StatelessWidget {
  const StaffAccountPart({super.key, required this.part, required this.session, required this.store});
  final StaffAccountSection part;
  final Session session;
  final StaffStore store;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([session, store]),
    builder: (context, _) {
      final state = session.state;
      if (state is! SignedIn) return const SizedBox.shrink();
      return switch (part) {
        StaffAccountSection.details => _details(context, state.me),
        StaffAccountSection.role => _role(context, state.me),
      };
    },
  );

  static Widget _cards(BuildContext context, List<Widget> cards, {String? note}) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (final (i, card) in cards.indexed) ...[
        if (i > 0) const SizedBox(height: 10),
        Rise(index: i ~/ 2, child: card),
      ],
      if (note != null)
        Padding(
          padding: const EdgeInsets.fromLTRB(6, 14, 6, 0),
          child: Text(note, style: Words.detail(context.look.detail)),
        ),
    ],
  );

  Widget _details(BuildContext context, Me me) {
    final number = me.phoneE164 ?? '';
    void change(Changing what) => unawaited(changeDetail(context, session, me, what));
    return _cards(context, [
      AccountFact(
        tr('Name'),
        me.name.isEmpty ? tr('Not given') : me.name,
        action: tr('Change'),
        actionLabel: tr('Change your name'),
        onAction: () => change(Changing.name),
      ),
      AccountFact(tr('Work email'), me.email ?? tr('None, you sign in with your mobile')),
      AccountFact(
        tr('Work mobile'),
        number.isEmpty ? tr('Not given') : maskedPhone(number),
        chip: number.isEmpty
            ? null
            : CareChip(
                me.phoneVerified ? tr('Verified') : tr('Not verified yet'),
                tone: me.phoneVerified ? Tone.confirmed : Tone.awaiting,
              ),
        action: number.isEmpty ? tr('Add') : tr('Change'),
        actionLabel: number.isEmpty ? tr('Add your mobile') : tr('Change your mobile'),
        onAction: () => change(Changing.phone),
      ),
      if (me.phoneCodes && !me.phoneVerified && number.isNotEmpty)
        CarePill(
          tr('Confirm this number'),
          icon: 'checkMark',
          kind: PillKind.soft,
          onTap: () => unawaited(confirmPhone(context, session, number)),
        ),
      AccountFact(
        tr('Date of birth'),
        bornLine(me.dateOfBirth),
        action: tr('Change'),
        actionLabel: tr('Change your date of birth'),
        onAction: () => change(Changing.born),
      ),
    ], note: tr('Your work email is how you sign in. An administrator can change it.'));
  }

  Widget _role(BuildContext context, Me me) {
    final dir = store.directory;
    if (dir == null) {
      return store.failure == null
          ? CareLoading(tr('Loading your role and unit'), height: 320)
          : CareEmpty(
              icon: 'alert',
              title: tr('This could not be read'),
              line: store.failure!,
              action: tr('Try again'),
              onAction: () => unawaited(store.load()),
            );
    }
    final role = roleOf(me);
    final admin = role == StaffRole.admin;
    final unit = dir.clinic(me.clinicId);
    final c = role == StaffRole.clinician ? dir.clinician(me.staffId) : null;
    return _cards(context, [
      AccountFact(tr('Role'), roleLabel[role]!),
      if (unit != null || admin) AccountFact(tr('Unit'), unit?.name ?? tr('Every unit')),
      if (c?.specialty != null) AccountFact(tr('Specialty'), c!.specialty!),
      if (c?.registrationYear != null) AccountFact(tr('Registered since'), '${c!.registrationYear}'),
      if (c != null && c.qualifications.isNotEmpty) AccountFact(tr('Qualifications'), c.qualifications.join(', ')),
      if (c != null && c.languages.isNotEmpty)
        AccountFact(tr('Consults in'), [for (final l in c.languages) languageName(l)].join(', ')),
      if (unit == null && !admin)
        CareEmpty(
          icon: 'building',
          title: tr('You have no unit yet'),
          line: tr("An administrator gives you one. The unit's schedule and patients appear after that."),
        ),
    ], note: unit == null || admin ? null : tr('An administrator sets your role and unit.'));
  }
}
