import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../auth/forms.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_form.dart';
import '../ui/care_page.dart';
import 'desk_notice.dart';
import 'refusals.dart';
import 'register.dart';

/// Who came out of the new patient's form: somebody just added, or a record
/// already on file that was chosen in place of a second one.
typedef Registered = ({RegisterEntry patient, bool added, bool book});

/// A minimal record: a name, a mobile number, the date of birth if known
/// (FR-BKG-07; web: NewPatient in Patients.tsx). Then the privacy notice, read
/// aloud, and what they say to it (FR-PRV-01). The register is asked first, so
/// nobody is read to who turns out to be on it. Without [books] the record is
/// only saved.
Future<Registered?> newPatient(BuildContext context, Api api, {String start = '', bool books = true}) => showCareSheet(
  context,
  builder: (_) => _NewPatient(api: api, start: start, books: books),
);

enum _Work { check, save, book }

class _NewPatient extends StatefulWidget {
  const _NewPatient({required this.api, required this.start, required this.books});
  final Api api;
  final String start;
  final bool books;

  @override
  State<_NewPatient> createState() => _NewPatientState();
}

class _NewPatientState extends State<_NewPatient> {
  // What was searched for is most often their name, or their number.
  late final _number = RegExp(r'\d').hasMatch(widget.start);
  late final given = TextEditingController(text: _number ? '' : splitName(widget.start)?.$1 ?? widget.start.trim());
  late final family = TextEditingController(text: _number ? '' : splitName(widget.start)?.$2 ?? '');
  late final phone = TextEditingController(text: _number ? widget.start.trim() : '');
  final born = TextEditingController();

  late final form = CareForm({
    'given': () => given.text.trim().isEmpty ? tr('Enter their given name.') : null,
    'family': () => family.text.trim().isEmpty ? tr('Enter their family name.') : null,
    'phone': () => isMobile(normalisePhone(phone.text)) ? null : tr('Enter a mobile number, such as 6 70 00 00 00.'),
    'born': () => born.text.trim().isNotEmpty && birthDate(born.text) == null
        ? tr('Enter a real date, such as 02/04/1990, or leave it empty.')
        : null,
  });

  /// Already on the register with this number, or by this name and birthday.
  List<RegisterEntry>? shared;
  bool sameNumber = false;
  List<RegisterEntry>? alike;
  bool another = false;

  bool reading = false;

  /// Under age, as the service counts it: the notice is read to whoever came along.
  bool child = false;
  String language = 'en';
  Said? said;
  bool asked = false;

  _Work? work;
  String? failure;

  bool get busy => work != null;
  bool get _waiting => (shared != null && !sameNumber) || (alike != null && !another);

  @override
  void dispose() {
    form.dispose();
    for (final c in [given, family, phone, born]) {
      c.dispose();
    }
    super.dispose();
  }

  /// Another name or date is another question to the register.
  void _renamed(String _) => setState(() {
    alike = null;
    another = false;
  });

  /// Asks the service: first whether they are new, then to keep them.
  Future<void> _send(_Work what) async {
    if (busy) return;
    if (!reading && !form.ready()) return;
    if (what != _Work.check && said == null) {
      unawaited(HapticFeedback.heavyImpact());
      return setState(() => asked = true);
    }
    setState(() {
      work = what;
      failure = null;
    });
    try {
      final made = await widget.api.send('POST', '/patients', {
        if (what == _Work.check)
          'checkOnly': true
        else if (said == Said.agreed)
          'privacyNotice': answered(Said.agreed, language),
        'givenName': given.text.trim(),
        'familyName': family.text.trim(),
        'phoneE164': normalisePhone(phone.text),
        if (birthDate(born.text) case final String date) 'dateOfBirth': date,
        if (sameNumber) 'sameNumberConfirmed': true,
        if (another) 'samePersonConfirmed': true,
      });
      if (!mounted) return;
      if (what != _Work.check) {
        return Navigator.of(context).pop((patient: RegisterEntry(made), added: true, book: what == _Work.book));
      }
      FocusScope.of(context).unfocus();
      setState(() {
        child = made['underAge'] == true;
        reading = true;
        work = null;
      });
    } on ApiError catch (e) {
      if (!mounted) return;
      unawaited(HapticFeedback.heavyImpact());
      setState(() {
        work = null;
        final known = e.status == 409 ? e.detail : null;
        if (known?['patients'] case final List people) {
          final entries = [for (final p in people) RegisterEntry(p as Map<String, dynamic>)];
          known!['rule'] == 'SAME_PERSON' ? alike = entries : shared = entries;
          reading = false;
        } else {
          failure =
              '${staffFailure(e)}${e.outcomeUnknown ? tr(' Look for them in the register first.') : tr(' Nothing was saved.')}';
        }
      });
    }
  }

  void _choose(RegisterEntry known) => Navigator.of(context).pop((patient: known, added: false, book: false));

  @override
  Widget build(BuildContext context) => reading ? _notice(context) : _who(context);

  Widget _who(BuildContext context) => ListenableBuilder(
    listenable: form,
    builder: (context, _) => CareSheet(
      key: const ValueKey('who'),
      icon: 'user',
      title: tr('New patient'),
      line: tr('A name and a mobile number are enough. They can create an account later with the same number.'),
      held: busy,
      pills: [
        CarePill(tr('Cancel'), kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
        CarePill(
          busy ? tr('Checking') : tr('Next'),
          busy: busy,
          onTap: busy || _waiting ? null : () => unawaited(_send(_Work.check)),
        ),
      ],
      children: [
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
                action: TextInputAction.next,
                max: 60,
                enabled: !busy,
                wrong: form.said('given'),
                onChanged: _renamed,
              ),
              const SizedBox(height: 14),
              CareField(
                key: form.place('family'),
                label: tr('Family name'),
                icon: 'user',
                controller: family,
                focus: form.node('family'),
                capitals: TextCapitalization.words,
                action: TextInputAction.next,
                max: 60,
                enabled: !busy,
                wrong: form.said('family'),
                onChanged: _renamed,
              ),
              const SizedBox(height: 14),
              CarePhoneField(
                key: form.place('phone'),
                controller: phone,
                focus: form.node('phone'),
                action: TextInputAction.next,
                help: tr('Reminders go here by text message.'),
                enabled: !busy,
                wrong: form.said('phone'),
                onChanged: (_) => setState(() {
                  shared = null;
                  sameNumber = false;
                }),
              ),
              const SizedBox(height: 14),
              CareBornField(
                key: form.place('born'),
                controller: born,
                label: tr('Date of birth, if known'),
                focus: form.node('born'),
                action: TextInputAction.done,
                enabled: !busy,
                wrong: form.said('born'),
                onChanged: _renamed,
              ),
            ],
          ),
        ),
        if (alike != null)
          ..._known(
            alike!,
            one: tr(
              'A patient of this name was born the same day. If this is the same person, choose their record so their history stays together.',
            ),
            many: tr(
              '{0} patients of this name were born the same day. If this is one of them, choose their record so their history stays together.',
              [alike!.length],
            ),
            tick: tr('This is another person'),
            on: another,
            onTick: (on) => setState(() => another = on),
          ),
        if (shared != null)
          ..._known(
            shared!,
            one: tr(
              'A patient already has this number. Families often share a phone: if this is the same person, open their record.',
            ),
            many: tr(
              '{0} patients already have this number. Families often share a phone: if this is one of them, open their record.',
              [shared!.length],
            ),
            tick: tr('This is someone else sharing the number'),
            on: sameNumber,
            onTick: (on) => setState(() => sameNumber = on),
          ),
        if (failure != null) ...[const SizedBox(height: 16), CareNotice(failure!, tone: CareTone.bad)],
      ],
    ),
  );

  List<Widget> _known(
    List<RegisterEntry> people, {
    required String one,
    required String many,
    required String tick,
    required bool on,
    required ValueChanged<bool> onTick,
  }) => [
    const SizedBox(height: 18),
    CareNotice(people.length == 1 ? one : many),
    for (final p in people) ...[const SizedBox(height: 10), PersonRow(p, onTap: busy ? null : () => _choose(p))],
    const SizedBox(height: 10),
    CareTick(title: tick, on: on, onChanged: busy ? null : onTick),
  ];

  Widget _notice(BuildContext context) {
    final no = said == Said.refused;
    final name = given.text.trim();
    return CareSheet(
      key: const ValueKey('notice'),
      icon: 'shield',
      title: child ? tr('Read aloud to whoever came with {0}', [name]) : tr('Read aloud to {0}', [name]),
      line: tr('In the language they know best.'),
      held: busy,
      pills: no
          ? [CarePill(tr('Close without saving'), onTap: () => Navigator.of(context).pop())]
          : [
              if (widget.books)
                CarePill(
                  tr('Save only'),
                  kind: PillKind.soft,
                  busy: work == _Work.save,
                  onTap: busy ? null : () => unawaited(_send(_Work.save)),
                ),
              CarePill(
                widget.books ? tr('Save and book') : tr('Save patient'),
                busy: work == (widget.books ? _Work.book : _Work.save),
                onTap: busy ? null : () => unawaited(_send(widget.books ? _Work.book : _Work.save)),
              ),
            ],
      children: [
        PersonChosen(
          initials: [name, family.text.trim()].where((w) => w.isNotEmpty).map((w) => w[0]).join(),
          name: '$name ${family.text.trim()}',
          about: phoneShown(normalisePhone(phone.text)),
          change: tr('Change their details'),
          onChange: busy ? null : () => setState(() => reading = false),
        ),
        const SizedBox(height: 14),
        NoticeToRead(
          child: child,
          language: language,
          onLanguage: (code) => setState(() => language = code),
          options: Said.values,
          said: said,
          onSaid: busy ? null : (answer) => setState(() => said = answer),
          wrong: asked && said == null ? tr('Choose what they said.') : null,
          means: switch (said) {
            Said.refused => tr('Nothing about them is saved. They can still be seen: note their visit on paper.'),
            Said.later => tr('For when they cannot answer now. Their record will say the notice is still to be read.'),
            _ => null,
          },
        ),
        if (failure != null) ...[const SizedBox(height: 16), CareNotice(failure!, tone: CareTone.bad)],
      ],
    );
  }
}
