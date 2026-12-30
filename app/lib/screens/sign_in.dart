import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../auth/auth.dart';
import '../auth/forms.dart';
import '../auth/session.dart';
import '../config.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_form.dart';
import '../ui/care_page.dart';
import '../ui/entry.dart';
import 'google_return.dart';

/// Signing in, for patients and for staff: each has a door of its own, since
/// they are two Cognito clients (FR-ACC-03). Staff have no Google and no
/// account to create: their administrator gives them one.
class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key, required this.session, this.audience = Audience.patient, this.email, this.notice});
  final Session session;
  final Audience audience;

  /// What another page says when it sends somebody here.
  final String? email;
  final String? notice;

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  late final name = TextEditingController(text: widget.email ?? '');
  final password = TextEditingController();
  late final form = CareForm({
    'name': () {
      final typed = _name;
      if (typed.isEmpty) return staff ? tr('Enter your work email or mobile') : tr('Enter your email address');
      if (isEmail(typed) || (staff && isMobile(typed))) return null;
      return staff
          ? tr('Enter a full email address or mobile number')
          : tr('Enter a full email address, like name@example.com');
    },
    'password': () => password.text.isEmpty ? tr('Enter your password') : null,
  });
  Going phase = Going.idle;
  bool google = false;
  bool finishing = false;
  String? failure;

  bool get staff => widget.audience == Audience.staff;
  String get _name => staff ? staffSignInName(name.text) : name.text.trim();

  @override
  void initState() {
    super.initState();
    // Why a sign-in that Cognito took did not hold, said by the page before.
    if (widget.session.state case Unresolved(:final message)) failure = message;
  }

  @override
  void dispose() {
    name.dispose();
    password.dispose();
    form.dispose();
    super.dispose();
  }

  void _typed(String _) => setState(() => failure = null);

  void _fail(String why) {
    if (!mounted) return;
    setState(() {
      failure = why;
      phase = Going.idle;
    });
    form.refuse();
  }

  Future<void> submit() async {
    if (phase != Going.idle || google) return;
    setState(() => failure = null);
    if (!form.ready()) return;
    FocusScope.of(context).unfocus();
    setState(() => phase = Going.working);
    try {
      final step = await widget.session.auth.signIn(widget.audience, _name, password.text);
      if (!mounted) return;
      switch (step) {
        case SignInStep.authenticatorCode:
          // Only an administrator has an authenticator, and administration is
          // the web console's alone.
          await widget.session.auth.signOut();
          _fail(tr('Administrators use the Atria console on the web.'));
        case SignInStep.newPassword:
          setState(() => phase = Going.idle);
          await context.push('/staff/new-password', extra: password.text);
        case SignInStep.confirmEmail:
          setState(() => phase = Going.idle);
          await context.push('/verify-email', extra: (_name, password.text, true));
        case SignInStep.done:
          setState(() => phase = Going.done);
          unawaited(HapticFeedback.mediumImpact());
          TextInput.finishAutofillContext();
          switch (await widget.session.refresh()) {
            case Unresolved(:final message):
              _fail(message);
            case SignedOut():
              _fail(tr('Sign-in did not complete. Try again.'));
            default:
          }
      }
    } on Object catch (e) {
      _fail(AuthFailure.said(e));
    }
  }

  /// Continue with Google (FR-ACC-02): the hosted sign-in in the browser,
  /// then GET /me as any sign-in; a new account then finishes its record.
  Future<void> withGoogle() async {
    if (phase != Going.idle || google) return;
    setState(() {
      google = true;
      failure = null;
    });
    final failed = await continueWithGoogle(
      widget.session,
      returned: () {
        if (mounted) setState(() => finishing = true);
      },
    );
    if (!mounted) return;
    // Signed in, the router takes over from the loader; otherwise back to
    // the form, with the reason.
    setState(() {
      google = false;
      finishing = finishing && failed == null;
      failure = failed;
    });
  }

  @override
  Widget build(BuildContext context) {
    if (finishing) return const SigningIn();
    final busy = phase != Going.idle || google;
    return ListenableBuilder(
      listenable: form,
      builder: (context, _) => EntryPage(
        staff: staff,
        title: staff ? tr('Staff sign-in') : tr('Sign in'),
        lede: Text(
          staff
              ? tr('With the account your administrator gave you.')
              : tr('Your visits, your place in the queue and your reminders.'),
        ),
        link: staff ? tr('Patient sign-in') : tr('Staff sign-in'),
        onLink: busy ? null : () => context.go(staff ? '/sign-in' : '/staff/sign-in'),
        help: staff
            ? tr('First time here? Use your temporary password, then choose your own. What you change is logged.')
            : tr('The front desk at {0} can confirm the email on your record.', [AtriaConfig.hospital]),
        dock: [
          CareGo(
            tr('Sign in'),
            phase: phase,
            going: tr('Signing in'),
            done: tr('Signed in'),
            onTap: google ? null : submit,
          ),
          if (!staff) ...[
            const EntryOr(),
            GoogleGo(busy: google, onTap: phase == Going.idle ? withGoogle : null),
            const SizedBox(height: 8),
            EntryElse(
              tr('New here?'),
              tr('Create an account'),
              onTap: busy ? null : () => context.push('/create-account'),
            ),
          ],
        ],
        children: [
          if (failure != null)
            EntrySays(failure!)
          else if (widget.notice != null)
            EntrySays(widget.notice!, tone: CareTone.told),
          CareShake(
            times: form.refusals,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                CareField(
                  key: form.place('name'),
                  label: staff ? tr('Work email or mobile') : tr('Email address'),
                  icon: 'mail',
                  controller: name,
                  focus: form.node('name'),
                  keyboard: TextInputType.emailAddress,
                  autofill: const [AutofillHints.username, AutofillHints.email],
                  action: TextInputAction.next,
                  enabled: !busy,
                  wrong: form.said('name'),
                  onChanged: _typed,
                ),
                const SizedBox(height: 16),
                CareField(
                  key: form.place('password'),
                  label: tr('Password'),
                  icon: 'lock',
                  controller: password,
                  focus: form.node('password'),
                  secret: true,
                  autofill: const [AutofillHints.password],
                  action: TextInputAction.done,
                  enabled: !busy,
                  wrong: form.said('password'),
                  onChanged: _typed,
                  onDone: submit,
                ),
              ],
            ),
          ),
          Align(
            alignment: Alignment.centerRight,
            child: CareLink(
              tr('Forgot password?'),
              onTap: busy
                  ? null
                  : () => context.push(staff ? '/staff/forgot-password' : '/forgot-password', extra: name.text),
            ),
          ),
        ],
      ),
    );
  }
}
