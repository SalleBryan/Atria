import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../auth/auth.dart' show AuthFailure;
import '../auth/forms.dart';
import '../auth/session.dart';
import '../config.dart';
import '../patient/data.dart' show ClinicClock;
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_form.dart';
import '../ui/care_page.dart';
import '../ui/entry.dart';
import 'sign_up.dart' show AgreeToTerms, nameWrong;

/// Finishing a patient's account (2026-09-29): Google gives a name and an
/// email only, so GET /me names what the record still lacks, and the app asks
/// for it before anything else, at every sign-in until it is given.
class CompleteProfileScreen extends StatefulWidget {
  const CompleteProfileScreen({super.key, required this.session, required this.me});
  final Session session;
  final Me me;

  @override
  State<CompleteProfileScreen> createState() => _CompleteProfileScreenState();
}

class _CompleteProfileScreenState extends State<CompleteProfileScreen> {
  late final given = TextEditingController(text: widget.me.givenName ?? '');
  late final family = TextEditingController(text: widget.me.familyName ?? '');
  final phone = TextEditingController();
  final born = TextEditingController();
  bool terms = false;
  Going phase = Going.idle;
  String? failure;

  List<String> get missing => widget.me.missing;
  late final form = CareForm({
    'given': () => nameWrong(given.text),
    'family': () => nameWrong(family.text, family: true),
    if (missing.contains('dateOfBirth'))
      'born': () => birthDate(born.text) == null ? tr('Enter day, month and year, like 02/04/1990') : null,
    if (missing.contains('phone'))
      'phone': () =>
          isMobile(normalisePhone(phone.text)) ? null : tr('Enter a Cameroonian mobile number, like 6 70 00 00 00'),
    if (missing.contains('terms')) 'terms': () => terms ? null : tr('Agree to the terms to use Atria'),
  });

  @override
  void dispose() {
    for (final field in [given, family, phone, born]) {
      field.dispose();
    }
    form.dispose();
    super.dispose();
  }

  void _typed(String _) => setState(() => failure = null);

  Future<void> save() async {
    if (phase != Going.idle || !form.ready()) return;
    FocusScope.of(context).unfocus();
    setState(() {
      phase = Going.working;
      failure = null;
    });
    try {
      await widget.session.api.send('PATCH', '/me', {
        if (given.text.trim() != widget.me.givenName) 'givenName': given.text.trim(),
        if (family.text.trim() != widget.me.familyName) 'familyName': family.text.trim(),
        if (missing.contains('phone')) 'phoneE164': normalisePhone(phone.text),
        if (missing.contains('dateOfBirth')) 'dateOfBirth': birthDate(born.text),
        if (missing.contains('terms')) 'acceptTerms': true,
      });
      if (mounted) setState(() => phase = Going.done);
      unawaited(HapticFeedback.mediumImpact());
      await widget.session.refresh();
      // Still here, so it could not be read back: it can be sent again.
      if (mounted) setState(() => phase = Going.idle);
    } on Object catch (e) {
      if (!mounted) return;
      setState(() {
        phase = Going.idle;
        failure = AuthFailure.said(e);
      });
      form.refuse();
    }
  }

  @override
  Widget build(BuildContext context) {
    final open = phase == Going.idle;
    return ListenableBuilder(
      listenable: form,
      builder: (context, _) => EntryPage(
        title: tr('Finish your account'),
        lede: Text(tr('Check your name, then add what is missing.')),
        dock: [
          CareGo(tr('Confirm'), phase: phase, going: tr('Saving'), done: tr('Saved'), onTap: save),
          const SizedBox(height: 6),
          EntryElse(tr('Not you?'), tr('Sign out'), onTap: open ? () => unawaited(widget.session.signOut()) : null),
        ],
        children: [
          if (failure != null) EntrySays(failure!),
          CareShake(
            times: form.refusals,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                CareField(
                  key: form.place('given'),
                  label: tr('Given name'),
                  icon: 'user',
                  controller: given,
                  focus: form.node('given'),
                  capitals: TextCapitalization.words,
                  autofill: const [AutofillHints.givenName],
                  action: TextInputAction.next,
                  enabled: open,
                  wrong: form.said('given'),
                  onChanged: _typed,
                ),
                const SizedBox(height: 16),
                CareField(
                  key: form.place('family'),
                  label: tr('Family name'),
                  icon: 'user',
                  controller: family,
                  focus: form.node('family'),
                  capitals: TextCapitalization.words,
                  autofill: const [AutofillHints.familyName],
                  action: TextInputAction.next,
                  enabled: open,
                  wrong: form.said('family'),
                  onChanged: _typed,
                ),
                if (missing.contains('dateOfBirth')) ...[
                  const SizedBox(height: 16),
                  CareBornField(
                    key: form.place('born'),
                    controller: born,
                    focus: form.node('born'),
                    help: tr('It tells you apart from someone with the same name.'),
                    enabled: open,
                    wrong: form.said('born'),
                    onChanged: _typed,
                  ),
                ],
                if (missing.contains('phone')) ...[
                  const SizedBox(height: 16),
                  CarePhoneField(
                    key: form.place('phone'),
                    controller: phone,
                    focus: form.node('phone'),
                    help: tr('For your visit messages. Never for adverts.'),
                    enabled: open,
                    wrong: form.said('phone'),
                    onChanged: _typed,
                  ),
                ],
                if (missing.contains('terms')) ...[
                  const SizedBox(height: 18),
                  AgreeToTerms(
                    key: form.place('terms'),
                    on: terms,
                    wrong: form.said('terms'),
                    onChanged: open ? (on) => setState(() => terms = on) : null,
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// A patient who deleted their account signs in again inside the 30 days
/// (2026-09-29): the app offers to take it back before anything else. One the
/// hospital deleted is only the hospital's to restore.
class RestoreAccountScreen extends StatefulWidget {
  const RestoreAccountScreen({super.key, required this.session, required this.me});
  final Session session;
  final Me me;

  @override
  State<RestoreAccountScreen> createState() => _RestoreAccountScreenState();
}

class _RestoreAccountScreenState extends State<RestoreAccountScreen> {
  Going phase = Going.idle;
  bool leaving = false;
  String? failure;

  Future<void> restore() async {
    if (phase != Going.idle || leaving) return;
    setState(() {
      phase = Going.working;
      failure = null;
    });
    try {
      await widget.session.api.send('POST', '/me/restore');
      if (mounted) setState(() => phase = Going.done);
      unawaited(HapticFeedback.mediumImpact());
      await widget.session.refresh();
      if (mounted) setState(() => phase = Going.idle);
    } on Object catch (e) {
      if (!mounted) return;
      setState(() {
        phase = Going.idle;
        failure = AuthFailure.said(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final deletion = widget.me.deletion ?? const {};
    final theirs = deletion['by'] != 'ADMIN';
    final purge = DateTime.tryParse('${deletion['purgeAt'] ?? ''}');
    final grace = (deletion['graceDays'] as num?)?.toInt() ?? 0;
    final left = purge == null ? 0 : (purge.difference(DateTime.now()).inMinutes / (24 * 60)).ceil().clamp(0, 9999);
    return EntryPage(
      title: tr('Your account is deleted'),
      lede: Text(
        theirs
            ? tr('You can still take it back as it was.')
            : tr('It was deleted by the hospital. The front desk at {0} can restore it.', [AtriaConfig.hospital]),
      ),
      dock: [
        if (theirs) ...[
          CareGo(
            tr('Restore my account'),
            phase: phase,
            going: tr('Restoring your account'),
            done: tr('Account restored'),
            onTap: leaving ? null : restore,
          ),
          const SizedBox(height: 10),
        ],
        CarePill(
          leaving ? tr('Signing out') : (theirs ? tr('Keep it deleted and sign out') : tr('Sign out')),
          kind: PillKind.soft,
          busy: leaving,
          onTap: phase != Going.idle || leaving
              ? null
              : () {
                  setState(() => leaving = true);
                  unawaited(widget.session.signOut());
                },
        ),
      ],
      children: [
        if (failure != null) EntrySays(failure!),
        if (purge != null) ...[
          CareCard(
            child: MergeSemantics(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Wrap(
                    crossAxisAlignment: WrapCrossAlignment.end,
                    spacing: 10,
                    children: [
                      Text('$left', style: Words.title(look.title).copyWith(fontSize: 52, height: 1)),
                      Padding(
                        padding: const EdgeInsets.only(bottom: 5),
                        child: Text(left == 1 ? tr('day left') : tr('days left'), style: Words.name(look.title)),
                      ),
                    ],
                  ),
                  if (grace > 0) ...[
                    const SizedBox(height: 14),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(5),
                      child: LinearProgressIndicator(
                        value: (left / grace).clamp(0, 1).toDouble(),
                        minHeight: 10,
                        color: look.next,
                        backgroundColor: look.soft,
                        semanticsLabel: tr('Time left'),
                      ),
                    ),
                  ],
                  const SizedBox(height: 12),
                  Text(tr('Erased for good on {0}', [ClinicClock.long(purge)]), style: Words.detail(look.detail)),
                ],
              ),
            ),
          ),
          const SizedBox(height: 18),
        ],
        if (theirs) ...[
          CareSaid('checkMark', tr('Your details and past visits come back.'), ink: look.title, mark: look.nextInk),
          const SizedBox(height: 12),
          CareSaid(
            'calendar',
            tr('Cancelled visits stay cancelled. Book again once you are back.'),
            ink: look.title,
            mark: look.nextInk,
          ),
        ],
      ],
    );
  }
}
