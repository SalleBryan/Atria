import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/api.dart';
import '../auth/forms.dart';
import '../auth/session.dart';
import '../config.dart';
import '../patient/booking.dart' show failureText;
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_form.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart';

/// Changing what the account holds, each in a pop-up of its own (PATCH /me).
enum Changing { name, phone, born }

/// "+237 6 70 •• •• 42": the mobile with its middle hidden, as the web shows it.
/// It never breaks over two lines.
String maskedPhone(String? e164) {
  if (e164 == null || e164.length < 8) return 'Not given';
  final cm = RegExp(r'^\+237(\d)(\d{2})\d{4}(\d{2})$').firstMatch(e164);
  if (cm != null) return '+237 ${cm[1]} ${cm[2]} •• •• ${cm[3]}'.replaceAll(' ', '\u00A0');
  return '${e164.substring(0, e164.length - 6)} •• •• ${e164.substring(e164.length - 2)}'.replaceAll(' ', '\u00A0');
}

/// "+237670000142" as "6 70 00 01 42", for the field after its +237.
String localMobile(String? e164) {
  final cm = RegExp(r'^\+237(\d)(\d{2})(\d{2})(\d{2})(\d{2})$').firstMatch(e164 ?? '');
  return cm == null ? (e164 ?? '') : [for (var i = 1; i <= 5; i++) cm[i]].join(' ');
}

const _saved = {
  Changing.name: 'Your name is saved. The front desk sees it too.',
  Changing.phone: 'Your mobile is saved. Reminders are texted there from now on.',
  Changing.born: 'Your date of birth is saved.',
};

Future<void> changeDetail(BuildContext context, Session session, Me me, Changing what) async {
  final done = await showCareSheet<Object>(
    context,
    builder: (_) => _ChangeSheet(session: session, me: me, what: what),
  );
  if (!context.mounted || done == null) return;
  // A confirmed number is replaced only by one that answers a code.
  if (done is String) return confirmPhone(context, session, done, isNew: true);
  say(context, _saved[what]!);
}

class _ChangeSheet extends StatefulWidget {
  const _ChangeSheet({required this.session, required this.me, required this.what});
  final Session session;
  final Me me;
  final Changing what;

  @override
  State<_ChangeSheet> createState() => _ChangeSheetState();
}

class _ChangeSheetState extends State<_ChangeSheet> {
  late final given = TextEditingController(text: widget.me.givenName ?? '');
  late final family = TextEditingController(text: widget.me.familyName ?? '');
  late final phone = TextEditingController(text: localMobile(widget.me.phoneE164));
  late final born = TextEditingController(
    text: switch (DateTime.tryParse(widget.me.dateOfBirth ?? '')) {
      final DateTime date => maskedDate(date),
      null => '',
    },
  );
  late final form = CareForm(switch (widget.what) {
    Changing.name => {
      'given': () => given.text.trim().isEmpty ? 'Enter your given name.' : null,
      'family': () => family.text.trim().isEmpty ? 'Enter your family name.' : null,
    },
    Changing.phone => {
      'phone': () =>
          isMobile(normalisePhone(phone.text)) ? null : 'Enter a Cameroonian mobile number, such as 6 70 00 00 00.',
    },
    Changing.born => {
      'born': () =>
          birthDate(born.text) == null ? 'Enter your date of birth as day, month and year, such as 02/04/1990.' : null,
    },
  });
  bool busy = false;
  String? failure;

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
    if (busy || !form.ready()) return;
    final number = normalisePhone(phone.text);
    if (widget.what == Changing.phone && widget.me.phoneVerified) {
      Navigator.of(context).pop<Object>(number == widget.me.phoneE164 ? null : number);
      return;
    }
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      await widget.session.api.send('PATCH', '/me', switch (widget.what) {
        Changing.name => {'givenName': given.text.trim(), 'familyName': family.text.trim()},
        Changing.phone => {'phoneE164': number},
        Changing.born => {'dateOfBirth': birthDate(born.text)},
      });
      await widget.session.refresh();
      unawaited(HapticFeedback.mediumImpact());
      if (mounted) Navigator.of(context).pop<Object>(true);
    } on ApiError catch (e) {
      if (!mounted) return;
      setState(() {
        busy = false;
        failure = failureText(e);
      });
      form.refuse();
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: form,
    builder: (context, _) => CareSheet(
      icon: widget.what == Changing.phone ? 'phone' : 'user',
      title: switch (widget.what) {
        Changing.name => 'Change your name',
        Changing.phone => 'Change your mobile',
        Changing.born => 'Change your date of birth',
      },
      line: switch (widget.what) {
        Changing.name => 'As it is written on your papers. The front desk sees it too.',
        Changing.phone => 'Your reminders are texted here.',
        Changing.born => 'It decides which visits you can book for yourself.',
      },
      held: busy,
      pills: [
        CarePill('Keep as it was', kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
        CarePill(busy ? 'Saving' : 'Save', busy: busy, onTap: busy ? null : () => unawaited(save())),
      ],
      children: [
        CareShake(
          times: form.refusals,
          child: Padding(
            // The label floats into the outline, and is not to be cut there.
            padding: const EdgeInsets.only(top: 8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: switch (widget.what) {
                Changing.name => [
                  CareField(
                    key: form.place('given'),
                    label: 'Given name',
                    icon: 'user',
                    controller: given,
                    focus: form.node('given'),
                    capitals: TextCapitalization.words,
                    autofill: const [AutofillHints.givenName],
                    action: TextInputAction.next,
                    enabled: !busy,
                    wrong: form.said('given'),
                    onChanged: _typed,
                  ),
                  const SizedBox(height: 16),
                  CareField(
                    key: form.place('family'),
                    label: 'Family name',
                    icon: 'user',
                    controller: family,
                    focus: form.node('family'),
                    capitals: TextCapitalization.words,
                    autofill: const [AutofillHints.familyName],
                    action: TextInputAction.done,
                    enabled: !busy,
                    wrong: form.said('family'),
                    onChanged: _typed,
                    onDone: save,
                  ),
                ],
                Changing.phone => [
                  CarePhoneField(
                    controller: phone,
                    focus: form.node('phone'),
                    enabled: !busy,
                    wrong: form.said('phone'),
                    onChanged: _typed,
                  ),
                ],
                Changing.born => [
                  CareBornField(
                    controller: born,
                    focus: form.node('born'),
                    enabled: !busy,
                    wrong: form.said('born'),
                    onChanged: _typed,
                  ),
                ],
              },
            ),
          ),
        ),
        if (failure != null) ...[const SizedBox(height: 14), CareNotice(failure!, tone: CareTone.bad)],
      ],
    ),
  );
}

// ------------------------------------------------------ confirming a number

/// What the server's rules mean for the person entering the code (ADR 0043).
const _codeRules = {
  'CODE_JUST_SENT': 'A code has just been sent. Give it a minute to arrive.',
  'TOO_MANY_FOR_NUMBER': 'This number has had all its codes for today. Try again tomorrow.',
  'TOO_MANY_TODAY': 'No more codes can be sent today. Try again tomorrow. Everything else works as before.',
  'CODE_OVER': 'That code is no longer good. Ask for a new one.',
  'CONFIRMED': 'This number is already confirmed.',
  'NOT_REACHABLE': 'Codes can only be texted to a Cameroonian mobile number.',
  'CODES_OFF': 'Codes are not being sent at the moment.',
};

Map<String, dynamic> _detail(ApiError e) => switch (e.detail) {
  final Map<String, dynamic> found => found,
  _ => const {},
};

String _codeRefusal(ApiError e) {
  final detail = _detail(e);
  if (detail['rule'] == 'CODE_WRONG') {
    final left = detail['left'] as num?;
    if (left == null) return 'That is not the code. Check the text and try again.';
    return 'That is not the code. You have $left ${left == 1 ? 'try' : 'tries'} left.';
  }
  return _codeRules[detail['rule']] ?? failureText(e);
}

/// Confirms a mobile number with a code texted to it (FR-ACC-15): the number
/// on the account, or a new one that takes its place once the code comes
/// back. Nothing is texted until the person asks, since each text costs money.
Future<void> confirmPhone(BuildContext context, Session session, String number, {bool isNew = false}) async {
  final done = await showCareSheet<bool>(
    context,
    builder: (_) => _ConfirmPhone(session: session, number: number, isNew: isNew),
  );
  if ((done ?? false) && context.mounted) say(context, 'Your mobile number is confirmed.');
}

class _ConfirmPhone extends StatefulWidget {
  const _ConfirmPhone({required this.session, required this.number, required this.isNew});
  final Session session;
  final String number;
  final bool isNew;

  @override
  State<_ConfirmPhone> createState() => _ConfirmPhoneState();
}

class _ConfirmPhoneState extends State<_ConfirmPhone> {
  final code = TextEditingController();
  Timer? timer;
  DateTime? nextAt;
  bool asked = false;
  bool busy = false;
  bool wrong = false;
  int shakes = 0;
  String? failure;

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
    timer?.cancel();
    code.dispose();
    super.dispose();
  }

  int get left => nextAt == null ? 0 : (nextAt!.difference(DateTime.now()).inMilliseconds / 1000).ceil().clamp(0, 3600);

  void _countTo(Object? instant) {
    nextAt = DateTime.tryParse('${instant ?? ''}');
    timer?.cancel();
    timer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (left == 0) t.cancel();
      if (mounted) setState(() {});
    });
  }

  Future<void> send() async {
    setState(() {
      busy = true;
      failure = null;
      wrong = false;
    });
    try {
      final sent = await widget.session.api.send('POST', '/me/phone/code', {
        if (widget.isNew) 'phoneE164': widget.number,
      });
      if (!mounted) return;
      code.clear();
      asked = true;
      _countTo(sent['nextAt']);
    } on ApiError catch (e) {
      if (!mounted) return;
      // One is on its way already, perhaps asked for before this was closed.
      if (_detail(e)['rule'] == 'CODE_JUST_SENT') {
        asked = true;
        _countTo(_detail(e)['nextAt']);
      }
      failure = _codeRefusal(e);
    }
    setState(() => busy = false);
  }

  Future<void> verify() async {
    if (busy) return;
    if (code.text.length != CareCode.digits) return _refused('Enter all 6 digits.');
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      await widget.session.api.send('POST', '/me/phone/verify', {'code': code.text});
      await widget.session.refresh();
      unawaited(HapticFeedback.mediumImpact());
      if (mounted) Navigator.of(context).pop(true);
    } on ApiError catch (e) {
      if (!mounted) return;
      // Only a refused code is typed again; a lost connection keeps it.
      if (_detail(e).isNotEmpty) code.clear();
      _refused(_codeRefusal(e));
    }
  }

  void _refused(String why) {
    unawaited(HapticFeedback.heavyImpact());
    setState(() {
      busy = false;
      wrong = true;
      shakes++;
      failure = why;
    });
  }

  @override
  Widget build(BuildContext context) {
    final phone = maskedPhone(widget.number);
    final wait = left;
    return CareSheet(
      icon: 'phone',
      title: widget.isNew ? 'Change your mobile number' : 'Confirm your mobile number',
      line: asked
          ? 'Enter the 6 digits we texted to $phone.'
          : widget.isNew
          ? 'We text a code to $phone. Your number changes once you enter it, and the old one stays until then.'
          : "We text a code to $phone. Entering it shows the number is yours, so your visits' messages reach the "
                'right person.',
      held: busy,
      pills: [
        if (asked)
          CarePill(
            wait > 0 ? 'New code in 0:${'$wait'.padLeft(2, '0')}' : 'Send a new code',
            kind: PillKind.soft,
            onTap: wait > 0 || busy ? null : () => unawaited(send()),
          )
        else
          CarePill('Not now', kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
        if (asked)
          CarePill(busy ? 'Checking' : 'Confirm', busy: busy, onTap: busy ? null : () => unawaited(verify()))
        else
          CarePill(busy ? 'Sending' : 'Send the code', busy: busy, onTap: busy ? null : () => unawaited(send())),
      ],
      children: [
        if (asked)
          CareShake(
            times: shakes,
            child: CareCode(controller: code, wrong: wrong, onComplete: () => unawaited(verify())),
          ),
        if (failure != null) ...[if (asked) const SizedBox(height: 14), CareNotice(failure!, tone: CareTone.bad)],
      ],
    );
  }
}

// ------------------------------------------------ the language of messages

/// The languages the hospital's messages can come in (the region pack's).
const messageLanguages = {'en': 'English', 'fr': 'Français', 'pcm': 'Pidgin'};

Future<void> changeLanguage(BuildContext context, Session session, Me me) async {
  final done = await showCareSheet<String>(
    context,
    builder: (_) => _LanguageSheet(session: session, now: me.preferredLanguage),
  );
  if (done != null && context.mounted) say(context, 'Your messages now come in ${messageLanguages[done]}.');
}

class _LanguageSheet extends StatefulWidget {
  const _LanguageSheet({required this.session, required this.now});
  final Session session;
  final String? now;

  @override
  State<_LanguageSheet> createState() => _LanguageSheetState();
}

class _LanguageSheetState extends State<_LanguageSheet> {
  late String chosen = widget.now ?? 'en';
  bool busy = false;
  String? failure;

  Future<void> save() async {
    if (chosen == widget.now) return Navigator.of(context).pop();
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      await widget.session.api.send('PATCH', '/me', {'preferredLanguage': chosen});
      await widget.session.refresh();
      if (mounted) Navigator.of(context).pop(chosen);
    } on ApiError catch (e) {
      if (!mounted) return;
      setState(() {
        busy = false;
        failure = failureText(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) => CareSheet(
    icon: 'globe',
    title: 'Language of messages',
    line: 'Your texts and emails come in this language. The app itself is in English for now.',
    held: busy,
    pills: [
      CarePill('Keep as it was', kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
      CarePill(busy ? 'Saving' : 'Save', busy: busy, onTap: busy ? null : () => unawaited(save())),
    ],
    children: [
      for (final MapEntry(key: code, value: name) in messageLanguages.entries) ...[
        if (code != messageLanguages.keys.first) const SizedBox(height: 10),
        CareOption(
          on: chosen == code,
          onTap: busy ? null : () => setState(() => chosen = code),
          label: name,
          minHeight: 56,
          child: (ink, _) => Align(
            alignment: Alignment.centerLeft,
            child: Text(name, style: Words.body(ink, weight: 700)),
          ),
        ),
      ],
      if (failure != null) ...[const SizedBox(height: 14), CareNotice(failure!, tone: CareTone.bad)],
    ],
  );
}

// --------------------------------------------------- signing out, deleting

Future<void> askSignOut(BuildContext context, Session session) async {
  final everywhere = await showCareSheet<bool>(
    context,
    builder: (sheet) => CareSheet(
      icon: 'signOut',
      title: 'Sign out',
      line: 'Your visits stay as they are.',
      pills: [CarePill('Stay signed in', kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
      children: [
        CareRow(
          icon: 'phone',
          title: 'This device',
          detail: 'Your other devices stay signed in',
          fill: sheet.look.ground,
          onTap: () => Navigator.of(sheet).pop(false),
        ),
        const SizedBox(height: 10),
        CareRow(
          icon: 'globe',
          title: 'All devices',
          detail: 'Others lose access within the hour',
          fill: sheet.look.ground,
          onTap: () => Navigator.of(sheet).pop(true),
        ),
      ],
    ),
  );
  if (everywhere != null) await session.signOut(everywhere: everywhere);
}

/// Deleting one's own account: what happens at once, and that nothing is
/// erased for 30 days.
Future<void> askDelete(BuildContext context, Session session) =>
    showCareSheet<void>(context, builder: (_) => _DeleteSheet(session: session));

class _DeleteSheet extends StatefulWidget {
  const _DeleteSheet({required this.session});
  final Session session;

  @override
  State<_DeleteSheet> createState() => _DeleteSheetState();
}

class _DeleteSheetState extends State<_DeleteSheet> {
  bool busy = false;
  String? failure;

  Future<void> delete() async {
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      await widget.session.api.send('DELETE', '/me');
      if (!mounted) return;
      Navigator.of(context).pop();
      await widget.session.signOut();
    } on ApiError catch (e) {
      if (!mounted) return;
      setState(() {
        busy = false;
        failure = failureText(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) => CareSheet(
    icon: 'alert',
    title: 'Delete your Atria account?',
    line: 'You will be signed out, and ${AtriaConfig.hospital} stops holding your appointments.',
    held: busy,
    pills: [
      CarePill('Keep my account', kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
      CarePill(
        busy ? 'Deleting' : 'Delete my account',
        kind: PillKind.danger,
        busy: busy,
        onTap: busy ? null : () => unawaited(delete()),
      ),
    ],
    children: [
      for (final (icon, point) in const [
        ('close', 'Your upcoming visits and queue places are cancelled, and their times given back.'),
        ('repeat', 'Sign in again within 30 days to restore your account.'),
        ('clock', 'After 30 days your details are erased for good.'),
      ])
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: CareSaid(icon, point, ink: context.look.title),
        ),
      if (failure != null) CareNotice(failure!, tone: CareTone.bad),
    ],
  );
}
