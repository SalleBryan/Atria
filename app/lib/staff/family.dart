import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/week_times.dart' show CareAsk;
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import 'refusals.dart';
import 'register.dart';
import 'sends.dart';
import 'visit_changes.dart' show askStaff;

/// Whose care a patient is in, on their record (FR-ACC-16, ADR 0039; web:
/// Family.tsx): a child's guardian, and the children a patient looks after.
/// The desk links the two once it has seen their papers, ends the link with a
/// reason, and joins a new account to the record it belongs to.
Map<String, String> get _relations => {
  'PARENT': tr('Parent'),
  'GUARDIAN': tr('Legal guardian'),
  'RELATIVE': tr('Relative'),
};

/// Why the desk could not, where the service names the rule.
String _why(ApiError e) => _refused[e.detail?['rule']] ?? staffFailure(e);

Map<String, String> get _refused => {
  'OF_AGE': tr('This patient is of age and needs no guardian.'),
  'GUARDIAN_NO_ACCOUNT': tr('The guardian needs an Atria account first.'),
  'GUARDIAN_AGE_UNKNOWN': tr("The guardian's date of birth is not on their record. Ask them to add it."),
  'GUARDIAN_UNDER_AGE': tr('A guardian has to be of age.'),
  'CHILD_AGE_UNKNOWN': tr("This patient's date of birth is needed first."),
  'HAS_GUARDIAN': tr('This patient has a guardian already. End that link first.'),
  'TOO_MANY_CHILDREN': tr('This guardian looks after as many children as the hospital allows.'),
  'RECORD_HAS_ACCOUNT': tr('This record has an account already.'),
  'NO_ACCOUNT': tr('That record has no account to join.'),
  'ACCOUNT_IN_USE': tr('That account is in use: it has visits or a family of its own.'),
  'NOT_THE_SAME_PERSON': tr('The two dates of birth are not the same.'),
};

String _guardianOf(RegisterEntry patient) => '/patients/${Uri.encodeComponent(patient.id)}/guardian';

/// The guardian, the children, or that a child still has nobody. Empty for an
/// adult who looks after no one.
List<Widget> familyCards(
  BuildContext context,
  Api api,
  RegisterEntry patient, {

  /// Whether this colleague may change it; everybody else only reads.
  required bool keeps,
  required void Function(Future<String?> asked) done,
}) {
  final guardian = patient.raw['guardian'] as Map<String, dynamic>?;
  final children = [for (final c in (patient.raw['children'] as List? ?? const [])) c as Map<String, dynamic>];
  void open(Object? id) => unawaited(context.push('/console/patients/$id'));
  Widget card(Map<String, dynamic> person, String about, {Widget? under}) {
    final entry = RegisterEntry({...person, 'patientProfileId': person['patientProfileId'] ?? ''});
    final row = CareRow(
      leading: CareFace(words: [entry.given, entry.family].nonNulls.map((w) => w[0]).join(), size: 46),
      title: entry.name,
      detail: about,
      onTap: entry.id.isEmpty ? null : () => open(entry.id),
      semanticLabel: tr('Open the record of {0}', [entry.name]),
    );
    return under == null ? row : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [row, under]);
  }

  return [
    if (guardian != null)
      card(
        guardian,
        [_relations[guardian['relation']], phoneShown(guardian['phoneE164'] as String?)].nonNulls.join(' · '),
        under: !keeps
            ? null
            : Padding(
                padding: const EdgeInsets.only(left: 8),
                child: CareLink(
                  tr("End the guardian's link"),
                  onTap: () => done(
                    askStaff(
                      context,
                      icon: 'users',
                      title: tr("End the guardian's link to {0}?", [patient.name]),
                      line: tr(
                        "The guardian can no longer see or book this patient's visits. Visits already booked stay.",
                      ),
                      go: tr('End the link'),
                      said: tr('{0} no longer has a guardian.', [patient.name]),
                      reason: true,
                      act: (reason) async {
                        if (reason.length < 3) return tr('Say why, in a few words.');
                        try {
                          await api.send('DELETE', _guardianOf(patient), {'reason': reason});
                          return null;
                        } on ApiError catch (e) {
                          return _why(e);
                        }
                      },
                    ),
                  ),
                ),
              ),
      )
    else if (patient.raw['underAge'] == true)
      CareCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(tr('No guardian yet'), style: Words.name(context.look.title)),
            const SizedBox(height: 4),
            Text(
              keeps
                  ? tr('This patient is under age. Link the adult who books and gets messages for them.')
                  : tr('This patient is under age. The front desk links their guardian.'),
              style: Words.detail(context.look.detail),
            ),
            if (keeps) ...[
              const SizedBox(height: 14),
              CarePill(
                tr('Link a guardian'),
                kind: PillKind.soft,
                onTap: () => done(
                  showCareSheet(
                    context,
                    builder: (_) => _Link(api: api, child: patient),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    for (final child in children)
      card(
        child,
        [
          child['ofAge'] == true ? tr('Now of age') : tr('In their care'),
          age(child['dateOfBirth'] as String?),
        ].nonNulls.join(' · '),
      ),
  ];
}

/// For a record nobody signs in to: the desk's way to give it the account its
/// patient made.
Future<String?> joinAccount(BuildContext context, Api api, RegisterEntry record) => showCareSheet(
  context,
  builder: (_) => _Join(api: api, record: record),
);

/// Whoever was found and chosen, or the search for them.
class _Who extends StatelessWidget {
  const _Who({
    required this.api,
    required this.not,
    required this.label,
    required this.chosen,
    required this.onPick,
    this.wrong,
  });
  final Api api;
  final String not;
  final String label;
  final RegisterEntry? chosen;
  final ValueChanged<RegisterEntry?>? onPick;
  final String? wrong;

  @override
  Widget build(BuildContext context) => chosen == null
      ? RegisterFinder(
          api: api,
          not: not,
          label: label,
          wrong: wrong,
          noMatch: tr('Check the spelling, or search by mobile or patient number.'),
          onPick: (p) => onPick?.call(p),
        )
      : PersonChosen.patient(
          chosen!,
          change: tr('Choose another'),
          onChange: onPick == null ? null : () => onPick!(null),
        );
}

class _Link extends StatefulWidget {
  const _Link({required this.api, required this.child});
  final Api api;
  final RegisterEntry child;

  @override
  State<_Link> createState() => _LinkState();
}

class _LinkState extends State<_Link> with Sends {
  RegisterEntry? guardian;
  String? relation;
  bool seen = false;
  bool tried = false;

  @override
  String? inOurWords(ApiError e) => _refused[e.detail?['rule']];

  Future<void> _save() async {
    if (guardian == null || relation == null || !seen) {
      unawaited(HapticFeedback.heavyImpact());
      return setState(() => tried = true);
    }
    await send(() async {
      await widget.api.send('PUT', _guardianOf(widget.child), {
        'guardianPatientProfileId': guardian!.id,
        'relation': relation,
        'consent': true,
      });
      return tr('{0} now has a guardian.', [widget.child.name]);
    });
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareSheet(
      icon: 'users',
      title: tr('Link a guardian to {0}', [widget.child.name]),
      line: tr('The guardian must be of age and have an Atria account.'),
      held: busy,
      pills: [
        cancel(),
        CarePill(tr('Link them'), busy: busy, onTap: busy ? null : () => unawaited(_save())),
      ],
      children: [
        _Who(
          api: widget.api,
          not: widget.child.id,
          label: tr("Guardian's name, mobile or number"),
          chosen: guardian,
          wrong: tried ? tr('Choose the guardian.') : null,
          onPick: busy ? null : (p) => setState(() => guardian = p),
        ),
        const SizedBox(height: 18),
        CareAsk(tr('Who they are to the child')),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final MapEntry(key: id, value: words) in _relations.entries)
              CareChoice(words, on: relation == id, onTap: busy ? null : () => setState(() => relation = id)),
          ],
        ),
        if (tried && relation == null) ...[
          const SizedBox(height: 8),
          Text(tr('Say who they are to the child.'), style: Words.detail(look.bad, weight: 600)),
        ],
        const SizedBox(height: 18),
        CareTick(
          title: tr('I have seen the papers that show it, and the guardian agrees.'),
          on: seen,
          wrong: tried && !seen ? tr('See their papers first.') : null,
          onChanged: busy ? null : (on) => setState(() => seen = on),
        ),
        ...wrong,
      ],
    );
  }
}

class _Join extends StatefulWidget {
  const _Join({required this.api, required this.record});
  final Api api;
  final RegisterEntry record;

  @override
  State<_Join> createState() => _JoinState();
}

class _JoinState extends State<_Join> with Sends {
  RegisterEntry? account;
  bool tried = false;

  @override
  String? inOurWords(ApiError e) => _refused[e.detail?['rule']];

  Future<void> _save() async {
    if (account == null) {
      unawaited(HapticFeedback.heavyImpact());
      return setState(() => tried = true);
    }
    await send(() async {
      await widget.api.send('POST', '/patients/${Uri.encodeComponent(widget.record.id)}/account', {
        'accountPatientProfileId': account!.id,
      });
      return tr('{0} can now sign in to this record.', [widget.record.name]);
    });
  }

  @override
  Widget build(BuildContext context) => CareSheet(
    icon: 'users',
    title: tr('Join an account to the record of {0}', [widget.record.name]),
    line: tr(
      'For somebody who made a new account, such as a child who came of age. The account must be new, with the '
      'same date of birth and no visits. It then opens this record.',
    ),
    held: busy,
    pills: [
      cancel(),
      CarePill(tr('Join them'), busy: busy, onTap: busy ? null : () => unawaited(_save())),
    ],
    children: [
      _Who(
        api: widget.api,
        not: widget.record.id,
        label: tr("The new account's name or mobile"),
        chosen: account,
        wrong: tried ? tr('Choose the account.') : null,
        onPick: busy ? null : (p) => setState(() => account = p),
      ),
      ...wrong,
    ],
  );
}
