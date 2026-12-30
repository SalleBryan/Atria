import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../auth/auth.dart';
import '../auth/forms.dart';
import '../auth/session.dart';
import '../ui/care_field.dart';
import '../ui/care_form.dart';
import '../ui/care_page.dart';
import '../ui/entry.dart';

/// A forgotten password, in three short steps: the account, the code sent to
/// its email, and the new password. Cognito checks the code and the password
/// together, so a code it refuses leads back to the code with the password kept.
class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key, required this.session, this.audience = Audience.patient, this.email});
  final Session session;
  final Audience audience;
  final String? email;

  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen> {
  late final name = TextEditingController(text: widget.email ?? '');
  final code = TextEditingController();
  final password = TextEditingController();
  final again = TextEditingController();
  int at = 0;
  Going phase = Going.idle;
  bool codeWrong = false;
  int shakes = 0;
  String? failure;
  String? said;

  late final account = CareForm({
    'name': () {
      final typed = _name;
      if (typed.isEmpty) return staff ? tr('Enter your work email or mobile') : tr('Enter your email address');
      if (isEmail(typed) || (staff && isMobile(typed))) return null;
      return staff
          ? tr('Enter a full email address or mobile number')
          : tr('Enter a full email address, like name@example.com');
    },
  });
  late final chosen = CareForm(CarePasswords.rules(password, again));

  bool get staff => widget.audience == Audience.staff;
  String get _name => staff ? staffSignInName(name.text) : name.text.trim();
  String get _signIn => staff ? '/staff/sign-in' : '/sign-in';

  @override
  void initState() {
    super.initState();
    code.addListener(() {
      if (code.text.isNotEmpty && codeWrong) {
        setState(() {
          codeWrong = false;
          failure = null;
        });
      }
    });
  }

  @override
  void dispose() {
    for (final field in [name, code, password, again]) {
      field.dispose();
    }
    account.dispose();
    chosen.dispose();
    super.dispose();
  }

  void _typed(String _) => setState(() => failure = null);

  void _to(int step) => setState(() {
    at = step;
    failure = null;
    said = null;
  });

  void _back() {
    if (phase != Going.idle) return;
    if (at > 0) return _to(at - 1);
    context.canPop() ? context.pop() : context.go(_signIn);
  }

  void _fail(Object why, {int? step, bool code = false}) {
    if (!mounted) return;
    unawaited(HapticFeedback.heavyImpact());
    setState(() {
      phase = Going.idle;
      if (step != null) at = step;
      codeWrong = code;
      failure = why is String ? why : AuthFailure.said(why);
      said = null;
      shakes++;
    });
  }

  Future<void> _send() => widget.session.auth.forgotPassword(widget.audience, _name);

  Future<void> next() async {
    if (phase != Going.idle) return;
    switch (at) {
      case 0:
        if (!account.ready()) return;
        FocusScope.of(context).unfocus();
        setState(() {
          phase = Going.working;
          failure = null;
        });
        try {
          await _send();
          if (!mounted) return;
          phase = Going.idle;
          code.clear();
          _to(1);
        } on Object catch (e) {
          // An account made without an email has nowhere to receive a code.
          final none = staff && e is AuthFailure && e.code == 'InvalidParameterException';
          _fail(
            none
                ? tr(
                    'That account has no email to send a code to. Ask your administrator for a new temporary password.',
                  )
                : e,
          );
        }
      case 1:
        if (code.text.length != CareCode.digits) return _fail(tr('Enter all six digits.'), code: true);
        _to(2);
      default:
        if (!chosen.ready()) return;
        await _save();
    }
  }

  Future<void> _save() async {
    FocusScope.of(context).unfocus();
    setState(() {
      phase = Going.working;
      failure = null;
    });
    final auth = widget.session.auth;
    try {
      await auth.confirmNewPassword(widget.audience, _name, code.text, password.text);
    } on Object catch (e) {
      final refused = e is AuthFailure && e.wrongCode;
      if (refused) code.clear();
      return _fail(e, step: refused ? 1 : null, code: refused);
    }
    if (!mounted) return;
    setState(() => phase = Going.done);
    unawaited(HapticFeedback.mediumImpact());
    TextInput.finishAutofillContext();
    try {
      if (await auth.signIn(widget.audience, _name, password.text) == SignInStep.done &&
          await widget.session.refresh() is SignedIn) {
        return;
      }
      await auth.signOut();
    } on Object catch (_) {
      // The password is changed all the same: only the signing in is left.
    }
    if (mounted) context.go(_signIn, extra: (name.text.trim(), tr('Password changed. Sign in with the new one.')));
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: at == 0 && phase == Going.idle && context.canPop(),
    onPopInvokedWithResult: (popped, _) {
      if (!popped) _back();
    },
    child: ListenableBuilder(
      listenable: Listenable.merge([account, chosen]),
      builder: (context, _) => EntryPage(
        staff: staff,
        title: [tr('Reset your password'), tr('Enter the code'), tr('Choose a new password')][at],
        lede: switch (at) {
          0 => Text(
            staff ? tr('We send a code to the email on your account.') : tr('We send a code to your email address.'),
          ),
          1 => EntryLine(
            'If ',
            name.text.trim(),
            tr(' has an account, a six-digit code is on its way. It works for one hour.'),
          ),
          _ => Text(tr('You sign in with it from now on.')),
        },
        link: tr('Sign in'),
        onLink: phase != Going.idle ? null : () => context.go(_signIn),
        step: (at: at, of: 3, back: at == 0 ? null : _back),
        help: at != 0
            ? null
            : staff
            ? tr('No email on your account? Ask your administrator for a new temporary password.')
            : tr('Signed up with Google? There is no Atria password to reset. Use Continue with Google to sign in.'),
        dock: [
          CareGo(
            [tr('Send the code'), tr('Continue'), tr('Save new password')][at],
            phase: phase,
            going: [tr('Sending the code'), '', tr('Saving the password')][at],
            done: tr('Password changed'),
            onTap: next,
          ),
          if (at == 1) ...[
            const SizedBox(height: 6),
            Center(
              child: CareAgain(
                onTap: () async {
                  try {
                    await _send();
                    code.clear();
                    if (mounted) {
                      setState(() {
                        failure = null;
                        said = tr('A new code is on its way. Only the latest one works.');
                      });
                    }
                  } on Object catch (e) {
                    _fail(e);
                    rethrow;
                  }
                },
              ),
            ),
          ],
        ],
        children: [
          if (failure != null) EntrySays(failure!) else if (said != null) EntrySays(said!, tone: CareTone.told),
          CareShake(
            times: shakes + account.refusals + chosen.refusals,
            child: switch (at) {
              0 => CareField(
                key: account.place('name'),
                label: staff ? tr('Work email or mobile') : tr('Email address'),
                icon: 'mail',
                controller: name,
                focus: account.node('name'),
                keyboard: TextInputType.emailAddress,
                autofill: const [AutofillHints.username, AutofillHints.email],
                action: TextInputAction.done,
                enabled: phase == Going.idle,
                wrong: account.said('name'),
                onChanged: _typed,
                onDone: next,
              ),
              1 => CareCode(controller: code, wrong: codeWrong, onComplete: () => unawaited(next())),
              _ => CarePasswords(
                form: chosen,
                label: tr('New password'),
                password: password,
                again: again,
                enabled: phase == Going.idle,
                onChanged: _typed,
                onDone: next,
              ),
            },
          ),
        ],
      ),
    ),
  );
}

/// A staff member's first sign-in (FR-ACC-05): the temporary password the
/// administrator gave is replaced by one of their own before anything opens.
class NewStaffPasswordScreen extends StatefulWidget {
  const NewStaffPasswordScreen({super.key, required this.session, this.temporary});
  final Session session;

  /// The temporary password, which the new one must not be (ADR 0018).
  final String? temporary;

  @override
  State<NewStaffPasswordScreen> createState() => _NewStaffPasswordScreenState();
}

class _NewStaffPasswordScreenState extends State<NewStaffPasswordScreen> {
  final password = TextEditingController();
  final again = TextEditingController();
  late final form = CareForm({
    ...CarePasswords.rules(password, again),
    'password': () => password.text.isNotEmpty && password.text == widget.temporary
        ? tr('Choose a different one from the temporary password')
        : CarePasswords.rules(password, again)['password']!(),
  });
  Going phase = Going.idle;
  String? failure;

  @override
  void dispose() {
    password.dispose();
    again.dispose();
    form.dispose();
    super.dispose();
  }

  void _fail(String why) {
    if (!mounted) return;
    setState(() {
      phase = Going.idle;
      failure = why;
    });
    form.refuse();
  }

  Future<void> save() async {
    if (phase != Going.idle || !form.ready()) return;
    FocusScope.of(context).unfocus();
    setState(() {
      phase = Going.working;
      failure = null;
    });
    try {
      final step = await widget.session.auth.setNewPassword(password.text);
      if (step == SignInStep.authenticatorCode) {
        await widget.session.auth.signOut();
        return _fail(tr('Administrators use the Atria console on the web.'));
      }
      if (!mounted) return;
      setState(() => phase = Going.done);
      unawaited(HapticFeedback.mediumImpact());
      if (await widget.session.refresh() case Unresolved(:final message)) _fail(message);
    } on Object catch (e) {
      _fail(AuthFailure.said(e));
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: form,
    builder: (context, _) => EntryPage(
      staff: true,
      title: tr('Choose your password'),
      lede: Text(tr('It replaces the temporary one, which stops working straight away.')),
      link: tr('Sign in'),
      onLink: phase != Going.idle ? null : () => context.go('/staff/sign-in'),
      help: tr('Nobody else can see it, not even your administrator.'),
      dock: [
        CareGo(
          tr('Save and continue'),
          phase: phase,
          going: tr('Saving the password'),
          done: tr('Password saved'),
          onTap: save,
        ),
      ],
      children: [
        if (failure != null) EntrySays(failure!),
        CareShake(
          times: form.refusals,
          child: CarePasswords(
            form: form,
            label: tr('New password'),
            password: password,
            again: again,
            enabled: phase == Going.idle,
            onChanged: (_) => setState(() => failure = null),
            onDone: save,
          ),
        ),
      ],
    ),
  );
}
