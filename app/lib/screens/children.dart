import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../auth/forms.dart';
import '../auth/session.dart';
import '../patient/booking.dart' show failureText;
import '../patient/children.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_form.dart';
import '../ui/care_page.dart';
import '../ui/care_select.dart';
import '../ui/expressive.dart' show Pressable;
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;

String get _known => tr(
  'Is the child already a patient here? Ask the front desk to link them to you, so that nobody else can open their visits.',
);

String _refusal(ApiError e) => childRefusal(e) ?? failureText(e);

/// "3 May 2015".
String _born(String? iso) => iso == null
    ? tr('not given')
    : ClinicClock.long(ClinicClock.onDate(iso.substring(0, 10))).split(' ').skip(1).join(' ');

/// Whose visits the page is about, and the way to another's. Only for somebody
/// who looks after a child (web: WhoseVisits).
class WhoseVisits extends StatelessWidget {
  const WhoseVisits({super.key, required this.store});
  final ChildrenStore store;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([store, store.acting]),
    builder: (context, _) {
      final child = store.acting.child;
      if (store.under.isEmpty && child == null) return const SizedBox.shrink();
      final look = context.look;
      final tablet = context.isTablet;
      final me = switch (store.session.state) {
        SignedIn(:final me) => me,
        _ => null,
      };
      return Padding(
        padding: EdgeInsets.fromLTRB(tablet ? 28 : 16, 10, tablet ? 28 : 16, 0),
        child: Row(
          children: [
            Expanded(child: Text(tr('Booking and visits for'), style: Words.detail(look.detail))),
            const SizedBox(width: 10),
            Flexible(
              // A long name in large letters has the room it needs.
              flex: 2,
              child: Pressable(
                onTap: () => unawaited(chooseWhose(context, store)),
                radius: 24,
                ink: look.next,
                semanticLabel: tr('Booking and visits for {0}. Change', [child?.givenName ?? tr('me')]),
                builder: (context, _) => Container(
                  constraints: const BoxConstraints(minHeight: 48),
                  padding: const EdgeInsets.fromLTRB(6, 6, 14, 6),
                  decoration: BoxDecoration(
                    color: child == null ? look.card : look.soft,
                    borderRadius: BorderRadius.circular(24),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      CareFace(words: initials(child?.givenName ?? me?.givenName, null), size: 36),
                      const SizedBox(width: 10),
                      Flexible(
                        child: Text(
                          child?.givenName ?? tr('Me'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Words.body(look.title, weight: 700),
                        ),
                      ),
                      const SizedBox(width: 8),
                      AtriaIcon('chevronDown', size: 16, color: look.detail),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      );
    },
  );
}

Future<void> chooseWhose(BuildContext context, ChildrenStore store) async {
  final now = store.acting.child?.id;
  final (String,)? picked = await showCareSheet<(String,)>(
    context,
    builder: (sheet) => CareSheet(
      icon: 'users',
      title: tr('Whose visits?'),
      line: tr('Every page shows and books for the one you choose.'),
      pills: [CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
      children: [
        for (final (id, name, line) in [
          ('', tr('Me'), tr('Your own visits')),
          for (final c in store.under) (c.id, c.name, tr('Born {0}', [_born(c.born)])),
        ]) ...[
          CareRow(
            icon: 'user',
            title: name,
            detail: line,
            fill: sheet.look.ground,
            on: id == (now ?? '') ? sheet.look.nextInk : null,
            onTap: () => Navigator.of(sheet).pop((id,)),
          ),
          const SizedBox(height: 10),
        ],
        CareRow(
          icon: 'plus',
          title: tr('Add a child'),
          fill: sheet.look.ground,
          onTap: () => Navigator.of(sheet).pop(('+',)),
        ),
      ],
    ),
  );
  if (picked == null || !context.mounted) return;
  if (picked.$1 == '+') return addChild(context, store);
  final child = store.under.where((c) => c.id == picked.$1).firstOrNull;
  store.acting.lookAfter(child?.id, child?.givenName ?? '');
  // A visit open on the page is somebody else's now.
  context.go('/home');
}

/// Children, in Account: whom this person looks after, or, for somebody under
/// age, who looks after them (web: ChildrenSection.tsx).
class ChildrenPart extends StatelessWidget {
  const ChildrenPart({super.key, required this.store, required this.me});
  final ChildrenStore store;
  final Me me;

  @override
  Widget build(BuildContext context) => me.underAge
      ? _MyGuardian(session: store.session, me: me)
      : ListenableBuilder(listenable: store, builder: (context, _) => _list(context));

  Widget _list(BuildContext context) {
    void add() => unawaited(addChild(context, store));
    if (store.none) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CareEmpty(
            icon: 'users',
            title: tr('Book for your child from your own account'),
            line: tr(
              'Add a child you look after. You book their visits and get their reminders, '
              'and their record stays separate from yours.',
            ),
            action: tr('Add a child'),
            onAction: add,
          ),
          const SizedBox(height: 14),
          _Note(_known),
        ],
      );
    }
    final children = store.children;
    if (children == null) {
      return store.failure == null
          ? CareLoading(tr('Loading the children you look after'), height: 260)
          : CareEmpty(
              icon: 'alert',
              title: tr('This could not be read'),
              line: store.failure!,
              action: tr('Try again'),
              onAction: () => unawaited(store.reload()),
            );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (i, child) in children.indexed) ...[
          Rise(
            index: i < 6 ? i : 6,
            child: _ChildCard(child, store: store),
          ),
          const SizedBox(height: 10),
        ],
        const SizedBox(height: 4),
        if (children.length < store.most)
          CarePill(tr('Add another child'), kind: PillKind.soft, icon: 'plus', onTap: add)
        else
          _Note(tooManyChildren(store.most)),
        const SizedBox(height: 14),
        _Note(
          tr(
            "You look after a child's visits until they are {0}. "
            'From then on their visits are private to them. {1}',
            [store.ageOfMajority, _known],
          ),
        ),
      ],
    );
  }
}

class _Note extends StatelessWidget {
  const _Note(this.words);
  final String words;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 6),
    child: Text(words, style: Words.detail(context.look.detail)),
  );
}

class _ChildCard extends StatelessWidget {
  const _ChildCard(this.child, {required this.store});
  final Child child;
  final ChildrenStore store;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      radius: 24,
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          MergeSemantics(
            child: Row(
              children: [
                CareFace(words: initials(child.givenName, child.familyName), size: 48),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(child.name, style: Words.name(look.title, weight: 700)),
                      const SizedBox(height: 2),
                      for (final line in [
                        if (child.ofAge)
                          tr('Now of age. Their visits are private to them.')
                        else ...[
                          tr('Born {0}', [_born(child.born)]),
                          ?child.relation?.says,
                          if (child.number != null) tr('Patient number {0}', [child.number]),
                        ],
                      ])
                        Text(line, style: Words.detail(look.detail)),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          CarePills(
            least: 130,
            pills: [
              CarePill(
                child.ofAge ? tr('Remove from my list') : tr('Stop looking after'),
                kind: PillKind.soft,
                onTap: () => unawaited(
                  showCareSheet<void>(
                    context,
                    builder: (_) => _StopSheet(child: child, store: store),
                  ),
                ),
              ),
              if (!child.ofAge)
                CarePill(
                  tr('See visits'),
                  onTap: () {
                    store.acting.lookAfter(child.id, child.givenName);
                    context.go('/home');
                  },
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _StopSheet extends StatefulWidget {
  const _StopSheet({required this.child, required this.store});
  final Child child;
  final ChildrenStore store;

  @override
  State<_StopSheet> createState() => _StopSheetState();
}

class _StopSheetState extends State<_StopSheet> {
  bool busy = false;
  String? failure;

  Future<void> _stop() async {
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      await widget.store.session.api.send('DELETE', '/me/children/${Uri.encodeComponent(widget.child.id)}');
      await widget.store.changed();
      if (mounted) Navigator.of(context).pop();
    } on ApiError catch (e) {
      if (!mounted) return;
      setState(() {
        busy = false;
        failure = _refusal(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.child.givenName;
    final ofAge = widget.child.ofAge;
    return CareSheet(
      icon: 'user',
      title: tr('Stop looking after {0}?', [name]),
      line: ofAge
          ? tr('{0} is of age, so their visits are already private to them. This only takes the name off your list.', [
              name,
            ])
          : tr(
              'You will no longer see or book visits for {0}. Their record stays at the hospital, '
              'and the front desk can link you again.',
              [name],
            ),
      held: busy,
      pills: [
        CarePill(tr('Keep'), kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
        CarePill(
          busy
              ? tr('Ending')
              : ofAge
              ? tr('Remove from my list')
              : tr('Stop looking after'),
          kind: PillKind.danger,
          busy: busy,
          onTap: busy ? null : () => unawaited(_stop()),
        ),
      ],
      children: [if (failure != null) CareNotice(failure!, tone: CareTone.bad)],
    );
  }
}

/// Adds one, then offers to book for them at once.
Future<void> addChild(BuildContext context, ChildrenStore store) async {
  final added = await showCareSheet<Child>(context, builder: (_) => _AddSheet(store: store));
  if (added == null || !context.mounted) return;
  final book = await showCareSheet<bool>(
    context,
    builder: (sheet) => CareSheet(
      icon: 'checkMark',
      title: tr('{0} is added', [added.givenName]),
      line: tr('Switch between your visits and theirs at the top of any page.'),
      pills: [
        CarePill(tr('Done'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop()),
        CarePill(tr('Book for {0}', [added.givenName]), onTap: () => Navigator.of(sheet).pop(true)),
      ],
      children: const [],
    ),
  );
  if (book != true || !context.mounted) return;
  store.acting.lookAfter(added.id, added.givenName);
  context.go('/find-care');
}

class _AddSheet extends StatefulWidget {
  const _AddSheet({required this.store});
  final ChildrenStore store;

  @override
  State<_AddSheet> createState() => _AddSheetState();
}

class _AddSheetState extends State<_AddSheet> {
  final given = TextEditingController();
  final family = TextEditingController();
  final born = TextEditingController();
  final code = TextEditingController();
  Relation? relation;
  bool consent = false;
  bool isNew = true;
  bool busy = false;
  String? failure;

  /// A name has letters, and no digits.
  static String? _name(TextEditingController field, String wrong) =>
      RegExp(r'\p{L}', unicode: true).hasMatch(field.text) && !field.text.contains(RegExp(r'\d')) ? null : wrong;

  late final form = CareForm({
    'given': () => isNew ? _name(given, tr("Enter the child's given name, without digits.")) : null,
    'family': () => isNew ? _name(family, tr("Enter the child's family name, without digits.")) : null,
    'born': () => isNew && birthDate(born.text) == null
        ? tr('Enter their date of birth as day, month and year, such as 02/04/2015.')
        : null,
    'code': () => !isNew && code.text.trim().isEmpty ? tr('Enter the code they were given.') : null,
    'relation': () => relation == null ? tr('Say who you are to the child.') : null,
    'consent': () => consent ? null : tr('This is needed to add a child.'),
  });

  @override
  void dispose() {
    for (final field in [given, family, born, code]) {
      field.dispose();
    }
    form.dispose();
    super.dispose();
  }

  void _typed(String _) => setState(() => failure = null);

  Future<void> _save() async {
    if (busy || !form.ready()) return;
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      final made = await widget.store.session.api.send('POST', '/me/children', {
        'relation': relation!.code,
        'consent': consent,
        if (isNew) ...{
          'givenName': given.text.trim(),
          'familyName': family.text.trim(),
          'dateOfBirth': birthDate(born.text),
        } else
          'code': code.text.trim(),
      });
      await widget.store.changed();
      unawaited(HapticFeedback.mediumImpact());
      if (mounted) Navigator.of(context).pop(Child(made));
    } on ApiError catch (e) {
      if (!mounted) return;
      setState(() {
        busy = false;
        failure = _refusal(e);
      });
      form.refuse();
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: form,
    builder: (context, _) => CareSheet(
      icon: 'user',
      title: tr('Add a child'),
      line: tr('You will book their visits and get their messages.'),
      held: busy,
      pills: [
        CarePill(tr('Close'), kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
        CarePill(busy ? tr('Adding') : tr('Add the child'), busy: busy, onTap: busy ? null : () => unawaited(_save())),
      ],
      children: [
        CareTabs(
          labels: [tr('New to the hospital'), tr('Has an account')],
          at: isNew ? 0 : 1,
          onPick: (i) => setState(() {
            isNew = i == 0;
            failure = null;
          }),
        ),
        const SizedBox(height: 18),
        CareShake(
          times: form.refusals,
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: _fields(context)),
        ),
        if (failure != null) ...[const SizedBox(height: 14), CareNotice(failure!, tone: CareTone.bad)],
      ],
    ),
  );

  List<Widget> _fields(BuildContext context) => [
    if (isNew) ...[
      for (final (id, field, label) in [
        ('given', given, tr("Child's given name")),
        ('family', family, tr("Child's family name")),
      ]) ...[
        CareField(
          key: form.place(id),
          label: label,
          icon: 'user',
          controller: field,
          focus: form.node(id),
          capitals: TextCapitalization.words,
          action: TextInputAction.next,
          enabled: !busy,
          wrong: form.said(id),
          onChanged: _typed,
        ),
        const SizedBox(height: 16),
      ],
      CareBornField(
        key: form.place('born'),
        label: tr("Child's date of birth"),
        controller: born,
        focus: form.node('born'),
        help: tr('Day, month and year, such as 02/04/2015.'),
        yearsBack: 8,
        enabled: !busy,
        wrong: form.said('born'),
        onChanged: _typed,
      ),
    ] else
      CareField(
        key: form.place('code'),
        label: tr('Their code'),
        icon: 'key',
        controller: code,
        focus: form.node('code'),
        capitals: TextCapitalization.characters,
        help: tr('They find it under Account, Your guardian. It works once, for a day.'),
        enabled: !busy,
        wrong: form.said('code'),
        onChanged: _typed,
      ),
    const SizedBox(height: 16),
    CareSelect<Relation?>(
      key: form.place('relation'),
      label: tr('Who you are to them'),
      value: relation,
      icon: 'users',
      options: [for (final r in Relation.values) (value: r, label: r.says, hint: null)],
      enabled: !busy,
      wrong: form.said('relation'),
      onPick: (r) => setState(() => relation = r),
    ),
    const SizedBox(height: 16),
    CareTick(
      key: form.place('consent'),
      title: tr('I am responsible for this child, and I agree that the hospital keeps their details for their care.'),
      on: consent,
      wrong: form.said('consent'),
      onChanged: busy ? null : (on) => setState(() => consent = on),
    ),
    if (isNew) ...[const SizedBox(height: 14), CareNotice(_known)],
  ];
}

/// For somebody under age: who books for them, or the code that lets a guardian start.
class _MyGuardian extends StatefulWidget {
  const _MyGuardian({required this.session, required this.me});
  final Session session;
  final Me me;

  @override
  State<_MyGuardian> createState() => _MyGuardianState();
}

class _MyGuardianState extends State<_MyGuardian> {
  bool busy = false;
  String? failure;
  ({String code, DateTime until})? given;

  Future<void> _ask() async {
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      final made = await widget.session.api.send('POST', '/me/guardian-code');
      given = (code: '${made['code']}', until: DateTime.parse('${made['until']}'));
    } on ApiError catch (e) {
      failure = _refusal(e);
    }
    if (mounted) setState(() => busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final guardian = widget.me.guardian;
    if (guardian != null) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CareCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(tr('Looks after your visits'), style: Words.detail(look.detail)),
                const SizedBox(height: 3),
                Text(guardian, style: Words.body(look.title, weight: 700)),
              ],
            ),
          ),
          const SizedBox(height: 14),
          _Note(
            tr(
              'They book, move and cancel your visits, and get the messages about them. You can read everything here. '
              'When you come of age this ends by itself, and your visits are yours alone.',
            ),
          ),
        ],
      );
    }
    final code = given;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (failure != null) ...[CareNotice(failure!, tone: CareTone.bad), const SizedBox(height: 12)],
        if (code != null)
          Semantics(
            liveRegion: true,
            child: CareCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(tr('Give this code to your parent or guardian'), style: Words.detail(look.detail)),
                  const SizedBox(height: 6),
                  Text(code.code, style: Words.title(look.nextInk)),
                  const SizedBox(height: 6),
                  Text(
                    tr('It works once, until {0} on {1}.', [ClinicClock.time(code.until), ClinicClock.day(code.until)]),
                    style: Words.detail(look.detail),
                  ),
                ],
              ),
            ),
          )
        else
          CareEmpty(
            icon: 'users',
            title: tr('A parent or guardian books for you'),
            line: tr(
              'You are under age, so an adult books your visits. Give them a code: they enter it in their own '
              'Atria account, under Account, Children.',
            ),
            action: busy ? tr('Getting it') : tr('Get a code'),
            onAction: busy ? null : () => unawaited(_ask()),
          ),
        const SizedBox(height: 14),
        _Note(tr('The front desk can also book for you, or link your guardian if you come together.')),
      ],
    );
  }
}
