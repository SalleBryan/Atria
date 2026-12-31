import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../auth/auth.dart';
import '../auth/forms.dart';
import '../auth/session.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_form.dart';
import '../ui/care_page.dart';
import '../ui/entry.dart';

/// Creating a patient's account (FR-ACC-01), in three short steps: who they
/// are, how to reach them, and a password. Cognito then sends a code to the
/// email ([VerifyEmailScreen]).
///
/// Somebody given a hospital's code joins that hospital (ADR 0049). The code is
/// looked up before they go on, so the page can say which hospital it is.
class SignUpScreen extends StatefulWidget {
  const SignUpScreen({super.key, required this.session});
  final Session session;

  @override
  State<SignUpScreen> createState() => _SignUpScreenState();
}

class _SignUpScreenState extends State<SignUpScreen> {
  final given = TextEditingController();
  final family = TextEditingController();
  final born = TextEditingController();
  final email = TextEditingController();
  final phone = TextEditingController();
  final password = TextEditingController();
  final again = TextEditingController();
  final hospital = TextEditingController();
  bool terms = false;

  /// The hospital code's field is shown once it is asked for.
  bool coded = false;
  String? codeWrong;
  ({String code, String name})? joining;
  int at = 0;
  Going phase = Going.idle;
  String? failure;

  late final steps = [
    CareForm({
      'given': () => nameWrong(given.text),
      'family': () => nameWrong(family.text, family: true),
      'born': () => birthDate(born.text) == null ? tr('Enter day, month and year, like 02/04/1990') : null,
      'hospital': () => codeWrong,
    }),
    CareForm({
      'email': () => email.text.trim().isEmpty
          ? tr('Enter your email address')
          : (isEmail(email.text) ? null : tr('Enter a full email address, like name@example.com')),
      'phone': () =>
          isMobile(normalisePhone(phone.text)) ? null : tr('Enter a Cameroonian mobile number, like 6 70 00 00 00'),
    }),
    CareForm({
      ...CarePasswords.rules(password, again),
      'terms': () => terms ? null : tr('Agree to the terms to create an account'),
    }),
  ];
  CareForm get form => steps[at];

  @override
  void dispose() {
    for (final field in [given, family, born, email, phone, password, again, hospital]) {
      field.dispose();
    }
    for (final step in steps) {
      step.dispose();
    }
    super.dispose();
  }

  void _typed(String _) => setState(() => failure = null);

  void _to(int step) {
    FocusScope.of(context).unfocus();
    setState(() {
      at = step;
      failure = null;
    });
  }

  void _back() {
    if (phase != Going.idle) return;
    if (at > 0) return _to(at - 1);
    context.canPop() ? context.pop() : context.go('/sign-in');
  }

  /// The code alone, however it was given: typed, or a whole join link pasted.
  String get _code {
    final link = RegExp('/join/([^/?#]+)').firstMatch(hospital.text)?.group(1);
    return (link ?? hospital.text).toUpperCase().replaceAll(RegExp('[^A-Z0-9]'), '');
  }

  /// Whether they may go on: they gave no code, or it joins a hospital.
  Future<bool> _found() async {
    final code = _code;
    if (code.isEmpty) {
      joining = null;
      return true;
    }
    if (joining?.code == code) return true;
    setState(() {
      phase = Going.working;
      failure = null;
    });
    try {
      final found = await widget.session.api.get('/hospitals/$code');
      joining = (code: code, name: '${found['name']}');
      return mounted;
    } on ApiError catch (e) {
      if (!mounted) return false;
      final unknown = e.status == 404;
      setState(() => unknown ? codeWrong = tr('No hospital has this code') : failure = e.message);
      form.refuse(unknown ? 'hospital' : null);
      return false;
    } finally {
      if (mounted) setState(() => phase = Going.idle);
    }
  }

  Future<void> next() async {
    if (phase != Going.idle || !form.ready()) return;
    if (at == 0) {
      if (await _found() && mounted) _to(1);
      return;
    }
    if (at < 2) return _to(at + 1);
    FocusScope.of(context).unfocus();
    setState(() {
      phase = Going.working;
      failure = null;
    });
    try {
      await widget.session.auth.signUp(
        NewAccount(
          email: email.text.trim(),
          password: password.text,
          givenName: given.text.trim(),
          familyName: family.text.trim(),
          phone: normalisePhone(phone.text),
          birthdate: birthDate(born.text)!,
          hospitalCode: joining?.code,
        ),
      );
      if (!mounted) return;
      TextInput.finishAutofillContext();
      setState(() => phase = Going.idle);
      // The password goes along, so the account signs in once it is confirmed.
      final change = await context.push<bool>('/verify-email', extra: (email.text.trim(), password.text, false));
      if (mounted && (change ?? false)) _to(1);
    } on Object catch (e) {
      if (!mounted) return;
      // An email that is taken is mended where it was typed.
      final taken = e is AuthFailure && e.code == 'UsernameExistsException';
      setState(() {
        phase = Going.idle;
        if (taken) at = 1;
        failure = AuthFailure.said(e);
      });
      form.refuse(taken ? 'email' : null);
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: at == 0 && phase == Going.idle && context.canPop(),
    onPopInvokedWithResult: (popped, _) {
      if (!popped) _back();
    },
    child: ListenableBuilder(
      listenable: form,
      builder: (context, _) => EntryPage(
        title: [tr('Create your account'), tr('How to reach you'), tr('Choose a password')][at],
        lede: Text(
          [
            tr('Your name as it is on your ID card.'),
            tr('Every booking and every change is sent here.'),
            tr('You sign in with it and your email address.'),
          ][at],
        ),
        link: tr('Sign in'),
        onLink: phase != Going.idle ? null : () => context.go('/sign-in'),
        step: (at: at, of: 3, back: at == 0 ? null : _back),
        dock: [
          if (at < 2)
            CareGo(tr('Continue'), phase: phase, going: tr('Checking the code'), done: '', onTap: next)
          else
            CareGo(
              tr('Create account'),
              phase: phase,
              going: tr('Creating your account'),
              done: tr('Created'),
              onTap: next,
            ),
        ],
        children: [
          if (failure != null) EntrySays(failure!),
          if (at > 0 && joining != null)
            EntrySays(tr('Your account will be with {0}.', [joining!.name]), tone: CareTone.told),
          CareShake(
            key: ValueKey(at),
            times: form.refusals,
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: _fields()),
          ),
        ],
      ),
    ),
  );

  List<Widget> _fields() {
    final open = phase == Going.idle;
    return switch (at) {
      0 => [
        CareField(
          key: form.place('given'),
          label: tr('Given name'),
          icon: 'user',
          controller: given,
          focus: form.node('given'),
          capitals: TextCapitalization.words,
          autofill: const [AutofillHints.givenName],
          action: TextInputAction.next,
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
          wrong: form.said('family'),
          onChanged: _typed,
        ),
        const SizedBox(height: 16),
        CareBornField(
          key: form.place('born'),
          controller: born,
          focus: form.node('born'),
          help: tr('It tells you apart from someone with the same name.'),
          wrong: form.said('born'),
          onChanged: _typed,
        ),
        if (coded) ...[
          const SizedBox(height: 16),
          CareField(
            key: form.place('hospital'),
            label: tr('Hospital code'),
            icon: 'pin',
            controller: hospital,
            focus: form.node('hospital'),
            capitals: TextCapitalization.characters,
            action: TextInputAction.done,
            help: tr('Eight letters and digits, or the whole link you were sent.'),
            wrong: form.said('hospital'),
            enabled: open,
            onChanged: (text) {
              codeWrong = null;
              _typed(text);
            },
            onDone: next,
          ),
        ] else
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: CareLink(
              tr('I have a hospital code'),
              onTap: () {
                setState(() => coded = true);
                WidgetsBinding.instance.addPostFrameCallback((_) => form.node('hospital').requestFocus());
              },
            ),
          ),
      ],
      1 => [
        CareField(
          key: form.place('email'),
          label: tr('Email address'),
          icon: 'mail',
          controller: email,
          focus: form.node('email'),
          keyboard: TextInputType.emailAddress,
          autofill: const [AutofillHints.email],
          action: TextInputAction.next,
          help: tr('We send a code here next, to confirm it is yours.'),
          wrong: form.said('email'),
          onChanged: _typed,
        ),
        const SizedBox(height: 16),
        CarePhoneField(
          key: form.place('phone'),
          controller: phone,
          focus: form.node('phone'),
          help: tr('For your visit messages. Never for adverts.'),
          wrong: form.said('phone'),
          onChanged: _typed,
        ),
      ],
      _ => [
        CarePasswords(form: form, password: password, again: again, enabled: open, onChanged: _typed),
        const SizedBox(height: 18),
        AgreeToTerms(
          key: form.place('terms'),
          on: terms,
          wrong: form.said('terms'),
          onChanged: open ? (on) => setState(() => terms = on) : null,
        ),
      ],
    };
  }
}

String? nameWrong(String text, {bool family = false}) => text.trim().isEmpty
    ? (family ? tr('Enter your family name') : tr('Enter your given name'))
    : (isName(text) ? null : tr('Use letters only, 60 at most'));

/// The terms and the privacy notice, to agree to and to read. Reading them
/// opens over the form, so nothing typed is lost.
class AgreeToTerms extends StatelessWidget {
  const AgreeToTerms({super.key, required this.on, required this.onChanged, this.wrong});
  final bool on;
  final ValueChanged<bool>? onChanged;
  final String? wrong;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      CareTick(
        title: tr('I agree to the Atria terms and privacy notice.'),
        on: on,
        wrong: wrong,
        fill: Theme.of(context).colorScheme.surface,
        onChanged: onChanged,
      ),
      CareLink(tr('Read the terms and privacy notice'), onTap: () => unawaited(context.push('/legal'))),
    ],
  );
}

/// The six digits Cognito sent to a new account's email. Then it signs in, so
/// the new patient lands on Home.
class VerifyEmailScreen extends StatefulWidget {
  const VerifyEmailScreen({super.key, required this.session, required this.email, this.password, this.earlier = false});
  final Session session;
  final String email;
  final String? password;

  /// The account was made before, and its email never confirmed.
  final bool earlier;

  @override
  State<VerifyEmailScreen> createState() => _VerifyEmailScreenState();
}

class _VerifyEmailScreenState extends State<VerifyEmailScreen> {
  final code = TextEditingController();
  Going phase = Going.idle;
  bool wrong = false;
  int shakes = 0;
  String? failure;
  String? said;

  @override
  void initState() {
    super.initState();
    code.addListener(() {
      if (code.text.isNotEmpty && wrong) {
        setState(() {
          wrong = false;
          failure = null;
        });
      }
    });
  }

  @override
  void dispose() {
    code.dispose();
    super.dispose();
  }

  void _refused(String why, {bool aboutCode = true}) {
    if (!mounted) return;
    unawaited(HapticFeedback.heavyImpact());
    setState(() {
      phase = Going.idle;
      wrong = aboutCode;
      failure = why;
      said = null;
      shakes++;
    });
  }

  Future<void> verify() async {
    if (phase != Going.idle) return;
    if (code.text.length != CareCode.digits) return _refused(tr('Enter all six digits.'));
    setState(() {
      phase = Going.working;
      failure = null;
    });
    final auth = widget.session.auth;
    try {
      await auth.confirmSignUp(widget.email, code.text);
    } on Object catch (e) {
      final refused = e is AuthFailure && e.wrongCode;
      if (refused) code.clear();
      return _refused(AuthFailure.said(e), aboutCode: refused);
    }
    if (!mounted) return;
    setState(() => phase = Going.done);
    unawaited(HapticFeedback.mediumImpact());
    try {
      if (widget.password != null &&
          await auth.signIn(Audience.patient, widget.email, widget.password!) == SignInStep.done &&
          await widget.session.refresh() is SignedIn) {
        return;
      }
    } on Object catch (_) {
      // Confirmed all the same: only the signing in is left to do by hand.
    }
    if (mounted) context.go('/sign-in', extra: (widget.email, tr('Email confirmed. Sign in to continue.')));
  }

  Future<void> resend() async {
    setState(() {
      failure = null;
      said = null;
    });
    try {
      await widget.session.auth.resendSignUpCode(widget.email);
      code.clear();
      if (mounted) setState(() => said = tr('A new code is on its way. Only the latest one works.'));
    } on Object catch (e) {
      _refused(AuthFailure.said(e), aboutCode: false);
      rethrow;
    }
  }

  @override
  Widget build(BuildContext context) => EntryPage(
    title: tr('Confirm your email'),
    lede: EntryLine(
      tr('Enter the six-digit code sent to '),
      widget.email,
      widget.earlier
          ? tr(' when you signed up. If it is more than 24 hours old, ask for a new one.')
          : tr('. It works for 24 hours.'),
    ),
    help: tr('Nothing yet? Look in spam or promotions, and check the address is spelled right.'),
    dock: [
      CareGo(tr('Confirm'), phase: phase, going: tr('Checking the code'), done: tr('Email confirmed'), onTap: verify),
      const SizedBox(height: 6),
      Center(
        child: CareAgain(waiting: !widget.earlier, onTap: resend),
      ),
    ],
    children: [
      if (failure != null) EntrySays(failure!) else if (said != null) EntrySays(said!, tone: CareTone.told),
      CareShake(
        times: shakes,
        child: CareCode(
          controller: code,
          wrong: wrong,
          enabled: phase == Going.idle,
          onComplete: () => unawaited(verify()),
        ),
      ),
      const SizedBox(height: 8),
      Align(
        alignment: Alignment.centerLeft,
        child: CareLink(
          widget.earlier ? tr('Use another email') : tr('Change the email'),
          onTap: phase != Going.idle
              ? null
              : () => context.canPop() ? context.pop(true) : context.go('/create-account'),
        ),
      ),
    ],
  );
}
