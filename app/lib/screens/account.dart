import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../api/api.dart';
import '../auth/session.dart';
import '../config.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'account_changes.dart';
import 'units.dart';

const _months = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/// "14 March 1994 · 32 years".
String bornLine(String? iso) {
  final born = DateTime.tryParse(iso ?? '');
  if (born == null) return 'Not given';
  final now = DateTime.now();
  var years = now.year - born.year;
  if (now.month < born.month || (now.month == born.month && now.day < born.day)) years--;
  return '${born.day} ${_months[born.month - 1]} ${born.year} · $years years';
}

/// The parts of an account, as the web has them (AccountPage.tsx).
enum AccountSection {
  details('Personal details', 'Your name, mobile and date of birth', 'user'),
  notifications('Notifications', 'Reminders and receipts', 'bell'),
  units('Units', 'Where each one is, and its hours', 'pin');

  const AccountSection(this.title, this.about, this.icon);
  final String title;
  final String about;
  final String icon;

  static AccountSection? named(String? name) => values.where((s) => s.name == name).firstOrNull;
}

/// Account: who is signed in, and a list to go on from. Each part opens on a
/// page of its own on a phone, and beside the list on a tablet, where the
/// first is open already.
class AccountScreen extends StatelessWidget {
  const AccountScreen({super.key, required this.session, required this.store, this.open});
  final Session session;
  final PatientStore store;
  final AccountSection? open;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: session,
    builder: (context, _) {
      final state = session.state;
      if (state is! SignedIn) return const SizedBox.shrink();
      if (!context.isTablet) return _list(context, state.me, null);
      final shown = open ?? AccountSection.details;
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
                  AccountPart(part: shown, session: session, store: store),
                ],
              ),
            ),
          ],
        ),
      );
    },
  );

  Widget _list(BuildContext context, Me me, AccountSection? shown) {
    final look = context.look;
    final tablet = context.isTablet;
    final side = tablet ? 18.0 : 16.0;
    void go(AccountSection part) => context.go(tablet ? '/account?section=${part.name}' : '/account/${part.name}');
    final rows = <Widget>[
      for (final part in AccountSection.values)
        CareRow(
          icon: part.icon,
          title: part.title,
          detail: part.about,
          on: part == shown ? look.nextInk : null,
          onTap: () => go(part),
        ),
      CareRow(
        icon: 'globe',
        title: 'Language of messages',
        detail: messageLanguages[me.preferredLanguage] ?? 'English',
        onTap: () => unawaited(changeLanguage(context, session, me)),
      ),
      CareRow(icon: 'shield', title: 'Terms and privacy', onTap: () => unawaited(context.push('/legal'))),
      CareRow(icon: 'signOut', title: 'Sign out', onTap: () => unawaited(askSignOut(context, session))),
    ];
    return ListView(
      padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 18, side, tablet ? 40 : 120),
      children: [
        Rise(
          child: AccountWho(me: me, kind: 'Patient'),
        ),
        const SizedBox(height: 14),
        for (final (i, row) in rows.indexed) ...[Rise(index: 1 + i ~/ 2, child: row), const SizedBox(height: 10)],
        const SizedBox(height: 8),
        Text('Atria 1.0.0 · ${AtriaConfig.hospital}', textAlign: TextAlign.center, style: Words.small(look.detail)),
      ],
    );
  }
}

/// Who is signed in, on the statement's blue.
class AccountWho extends StatelessWidget {
  const AccountWho({super.key, required this.me, required this.kind});
  final Me me;

  /// What they are here: a patient, or their role in the hospital.
  final String kind;

  @override
  Widget build(BuildContext context) {
    final face = CareFace(
      words: initials(me.givenName, me.familyName),
      size: 72,
      fill: onStatement.withValues(alpha: .16),
      ink: onStatement,
    );
    final words = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(kind, style: Words.detail(quietOnStatement, weight: 700)),
        const SizedBox(height: 2),
        Semantics(
          header: true,
          child: Text(me.name.isEmpty ? 'Your account' : me.name, style: Words.title(onStatement)),
        ),
        const SizedBox(height: 4),
        Text(me.email ?? 'No email on record', style: Words.detail(quietOnStatement)),
      ],
    );
    return CareCard(
      radius: 32,
      gradient: context.look.statement,
      padding: const EdgeInsets.all(20),
      child: MergeSemantics(
        child: LayoutBuilder(
          // Side by side only where the name and email keep their lines.
          builder: (context, box) => box.maxWidth < 90 + MediaQuery.textScalerOf(context).scale(190)
              ? Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Align(alignment: Alignment.centerLeft, child: face),
                    const SizedBox(height: 16),
                    words,
                  ],
                )
              : Row(
                  children: [
                    face,
                    const SizedBox(width: 18),
                    Expanded(child: words),
                  ],
                ),
        ),
      ),
    );
  }
}

/// One part of the account on a page of its own, on a phone.
class AccountPartScreen extends StatelessWidget {
  const AccountPartScreen({super.key, required this.part, required this.session, required this.store});
  final AccountSection part;
  final Session session;
  final PatientStore store;

  @override
  Widget build(BuildContext context) => CarePage(
    top: CareTop(
      part.title,
      back: 'Back to your account',
      onBack: () => context.canPop() ? context.pop() : context.go('/account'),
    ),
    child: ListView(
      padding: EdgeInsets.fromLTRB(16, 4, 16, 28 + MediaQuery.paddingOf(context).bottom),
      children: [
        ListenableBuilder(
          listenable: session,
          builder: (context, _) => AccountPart(part: part, session: session, store: store),
        ),
      ],
    ),
  );
}

class AccountPart extends StatelessWidget {
  const AccountPart({super.key, required this.part, required this.session, required this.store});
  final AccountSection part;
  final Session session;
  final PatientStore store;

  @override
  Widget build(BuildContext context) {
    final state = session.state;
    if (state is! SignedIn) return const SizedBox.shrink();
    if (part == AccountSection.details) return _Details(session: session, me: state.me);
    return ListenableBuilder(
      listenable: store,
      builder: (context, _) => switch (store.state) {
        DataReady(:final data) =>
          part == AccountSection.units
              ? HospitalUnits(clinics: data.clinics)
              : _Notifications(data: data, me: state.me),
        DataFailed(:final message) => CareEmpty(
          icon: 'alert',
          title: 'This could not be read',
          line: message,
          action: 'Try again',
          onAction: () => unawaited(store.reload()),
        ),
        DataLoading() => const CareLoading('Loading', height: 320),
      },
    );
  }
}

/// A name over what it says, with something to do about it at the end.
class AccountFact extends StatelessWidget {
  const AccountFact(this.name, this.says, {super.key, this.chip, this.action, this.actionLabel, this.onAction});
  final String name;
  final String says;
  final Widget? chip;
  final String? action;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      padding: const EdgeInsets.fromLTRB(20, 12, 14, 12),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 48),
        child: Row(
          children: [
            Expanded(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(name, style: Words.detail(look.detail)),
                      ?chip,
                    ],
                  ),
                  const SizedBox(height: 3),
                  Text(says, style: Words.body(look.title, weight: 700)),
                ],
              ),
            ),
            if (action != null) ...[
              const SizedBox(width: 12),
              CareLink(action!, semanticLabel: actionLabel ?? action!, onTap: onAction),
            ],
          ],
        ),
      ),
    );
  }
}

/// What the hospital holds about its patient, each changed on its own. The
/// email is the sign-in name, so it is shown and not changed. A confirmed
/// mobile changes only by a code to the new one.
class _Details extends StatelessWidget {
  const _Details({required this.session, required this.me});
  final Session session;
  final Me me;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final number = me.phoneE164 ?? '';
    final confirms = me.phoneCodes && !me.phoneVerified && number.isNotEmpty;
    void change(Changing what) => unawaited(changeDetail(context, session, me, what));
    final cards = [
      AccountFact(
        'Name',
        me.name.isEmpty ? 'Not given' : me.name,
        action: 'Change',
        actionLabel: 'Change your name',
        onAction: () => change(Changing.name),
      ),
      AccountFact('Email', me.email ?? 'Not given'),
      AccountFact(
        'Mobile',
        maskedPhone(number),
        chip: number.isEmpty
            ? null
            : CareChip(
                me.phoneVerified ? 'Verified' : 'Not verified yet',
                tone: me.phoneVerified ? Tone.confirmed : Tone.awaiting,
              ),
        action: !me.phoneVerified || me.phoneCodes ? 'Change' : null,
        actionLabel: 'Change your mobile',
        onAction: () => change(Changing.phone),
      ),
      if (confirms)
        CarePill(
          'Confirm this number',
          icon: 'checkMark',
          kind: PillKind.soft,
          onTap: () => unawaited(confirmPhone(context, session, number)),
        ),
      AccountFact(
        'Date of birth',
        bornLine(me.dateOfBirth),
        action: 'Change',
        actionLabel: 'Change your date of birth',
        onAction: () => change(Changing.born),
      ),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (i, card) in cards.indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          Rise(index: i ~/ 2, child: card),
        ],
        const SizedBox(height: 14),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6),
          child: Text(
            'Your email is how you sign in. The front desk at ${AtriaConfig.hospital} can help you if it changes.',
            style: Words.detail(look.detail),
          ),
        ),
        const SizedBox(height: 22),
        CareRow(
          icon: 'shield',
          title: 'Who can see your record',
          detail: 'Only your hospital and you',
          onTap: () => unawaited(context.push('/legal?doc=privacy')),
        ),
        const SizedBox(height: 10),
        CareRow(
          leading: Padding(
            padding: const EdgeInsets.only(left: 4),
            child: CareFace(icon: 'close', size: 46, fill: look.badSoft, ink: look.bad),
          ),
          title: 'Delete your account',
          detail: 'Your upcoming visits are cancelled. You have 30 days to change your mind.',
          onTap: () => unawaited(askDelete(context, session)),
        ),
      ],
    );
  }
}

/// How Atria reaches its patient. Which messages and how long before a visit
/// are not theirs to set yet, so this states what is sent and offers no
/// switch that would change nothing.
class _Notifications extends StatelessWidget {
  const _Notifications({required this.data, required this.me});
  final PatientData data;
  final Me me;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final lead = data.reminderLeadHours;
    // A visit a reminder is sent for: a set time with a named clinician.
    final next = upcoming(data.appointments)
        .where((a) => a.clinicianId != null && reminderAt(a, lead) != null)
        .firstOrNull;
    final at = next == null ? null : reminderAt(next, lead);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (i, (icon, title, line)) in [
          ('bell', 'SMS reminders', 'A text $lead ${lead == 1 ? 'hour' : 'hours'} before every visit'),
          ('clock', 'Short-notice bookings', 'A confirmation text straight away instead'),
          ('mail', 'Email confirmations', 'Booking and cancellation receipts'),
        ].indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          Rise(
            index: i,
            child: CareCard(
              padding: const EdgeInsets.fromLTRB(14, 12, 18, 12),
              child: MergeSemantics(
                child: Row(
                  children: [
                    CareDot(icon),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(title, style: Words.name(look.title)),
                          const SizedBox(height: 2),
                          Text(line, style: Words.detail(look.detail)),
                        ],
                      ),
                    ),
                    const SizedBox(width: 10),
                    const CareChip('On', tone: Tone.confirmed),
                  ],
                ),
              ),
            ),
          ),
        ],
        const SizedBox(height: 14),
        if (next == null || at == null)
          CareEmpty(
            icon: 'bell',
            title: 'No reminder is planned',
            line: 'Once you book a visit, the text you will get is shown here.',
            action: 'Find care',
            onAction: () => context.go('/find-care'),
          )
        else ...[
          const SizedBox(height: 8),
          CarePart('Your next text, ${ClinicClock.near(at).toLowerCase()} at ${ClinicClock.time(at)}'),
          const SizedBox(height: 10),
          Align(
            alignment: Alignment.centerLeft,
            child: Container(
              constraints: const BoxConstraints(maxWidth: 480),
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
              decoration: BoxDecoration(
                color: look.soft,
                borderRadius: const BorderRadius.all(Radius.circular(24))
                    .copyWith(bottomLeft: const Radius.circular(6)),
              ),
              child: Text(_text(next), style: Words.body(look.title)),
            ),
          ),
        ],
        const SizedBox(height: 14),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6),
          child: Text(
            'Booking receipts always go to your email, because they are your record of the visit.',
            style: Words.detail(look.detail),
          ),
        ),
      ],
    );
  }

  /// The reminder as it will be sent, dated as texts are: day, month, year.
  String _text(Appointment visit) {
    final date = ClinicClock.isoDate(visit.startAt).split('-').reversed.join('/');
    return 'Atria reminder: appointment $date at ${ClinicClock.time(visit.startAt)}, '
        '${data.clinicOf(visit)?.name ?? 'the clinic'}, ${data.clinicianOf(visit)?.name ?? ''}. '
        'Ref ${visit.reference}. To cancel: Atria app.';
  }
}
