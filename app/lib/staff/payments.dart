import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../config.dart';
import '../files/download.dart';
import '../patient/data.dart';
import '../patient/visit_record.dart' show moneyWords;
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart' hide Standing;
import '../ui/care_select.dart';
import '../ui/expressive.dart' show say;
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day.dart';
import 'day_rules.dart';
import 'payment_rules.dart';
import 'shown_top.dart';
import 'staff_files.dart';
import 'visit_changes.dart' show askStaff;

/// They change by the day, not by the minute.
const _slow = Duration(minutes: 5);

/// The payments a person has to look into, read for the page and for the day.
LiveRead<List<OpenPayment>> openPayments(StaffStore store) => LiveRead(store.api, () async {
  final found = await store.api.get('/payments');
  return [for (final p in (found['payments'] as List? ?? const [])) OpenPayment((p as Map).cast())];
}, every: _slow);

/// Payments (web: Payments.tsx, PaymentsTaken.tsx): what was taken, in cash
/// and by mobile money (ADR 0036), and the mobile payments nobody has answered
/// for (ADR 0035). It opens on the second while there is something in it.
///
/// Checking again asks the payment service; closing one takes a few words and
/// never marks the visit paid.
class PaymentsScreen extends StatefulWidget {
  const PaymentsScreen({super.key, required this.store});
  final StaffStore store;

  @override
  State<PaymentsScreen> createState() => _PaymentsScreenState();
}

class _PaymentsScreenState extends State<PaymentsScreen> {
  StaffStore get store => widget.store;

  late final LiveRead<List<OpenPayment>> open = openPayments(store)..addListener(_drawn);
  LiveRead<Takings>? taken;

  /// Settled once, when the list is first read: settling the last one must not turn the page over.
  bool? looking;

  String until = todayIso();
  int days = 1;

  /// The one being asked about, and what is dealt with here before the list is read again.
  String? busy;
  final gone = <String>{};
  String? failed;
  bool saving = false;

  Future<Takings> _readTaken() async {
    final from = ClinicClock.shiftDate(until, 1 - days);
    return Takings(await store.api.get('/payments/taken?${Uri(queryParameters: {'from': from, 'to': until}).query}'));
  }

  void _drawn() {
    if (looking == null && !open.loading) {
      looking = open.value?.isNotEmpty ?? true;
      if (looking == false) _toTaken();
    }
    setState(() {});
  }

  void _toTaken() =>
      taken ??= LiveRead(store.api, _readTaken, every: const Duration(minutes: 1))..addListener(() => setState(() {}));

  @override
  void initState() {
    super.initState();
    open;
  }

  @override
  void dispose() {
    open.dispose();
    taken?.dispose();
    super.dispose();
  }

  List<OpenPayment> get listed => [
    for (final p in open.value ?? const <OpenPayment>[])
      if (!gone.contains(p.id)) p,
  ];

  void _tab(int i) => setState(() {
    looking = i == 1;
    if (i == 0) _toTaken();
  });

  void _show({String? to, int? span}) {
    if ((to ?? until) == until && (span ?? days) == days) return;
    setState(() {
      until = to ?? until;
      days = span ?? days;
    });
    taken?.again();
  }

  @override
  Widget build(BuildContext context) {
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;
    final waiting = listed.length;
    return RefreshIndicator(
      color: context.look.next,
      onRefresh: () async => looking == false ? taken?.read() : open.read(),
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 14, side, tablet ? 40 : 124),
        children: [
          if (looking == false) _takenTop() else StaffTop(tr('Payments')),
          if (looking == null)
            CareLoading(tr('Reading the payments'), height: 300)
          else ...[
            CareTabs(
              labels: [
                tr('Taken'),
                waiting > 0 ? tr('To look into {0}', [waiting]) : tr('To look into'),
              ],
              at: looking! ? 1 : 0,
              onPick: _tab,
            ),
            const SizedBox(height: 12),
            if (looking!) ..._toLookInto() else ..._taken(),
          ],
        ],
      ),
    );
  }

  Widget _broken(VoidCallback again) => CareEmpty(
    icon: 'wallet',
    title: tr('The payments could not be read'),
    line: tr('Check the connection, then try again.'),
    action: tr('Try again'),
    onAction: again,
  );

  void _openVisit(String id) => unawaited(context.push('/console/visits/${Uri.encodeComponent(id)}'));

  /* --------------------------------------------------------- to look into */

  Future<void> _check(OpenPayment p) async {
    setState(() {
      busy = p.id;
      failed = null;
    });
    try {
      final answer = await store.api.send('POST', '/payments/${Uri.encodeComponent(p.id)}/check', const {});
      if (!mounted) return;
      final still = answer['listed'] == true;
      if (!still) gone.add(p.id);
      say(
        context,
        still
            ? tr('Still no answer. It stays here.')
            : answer['paid'] == true
            ? tr('{0} paid {1}. The visit is marked paid.', [p.name, p.amount])
            : tr('The payment did not go through. {0} can pay again.', [p.name]),
      );
    } on ApiError {
      failed = tr('The payment service did not answer. Try again in a moment.');
    }
    if (mounted) setState(() => busy = null);
  }

  Future<void> _close(OpenPayment p) async {
    final said = await askStaff(
      context,
      icon: p.twice ? 'undo' : 'close',
      title: p.twice ? tr('Money given back?') : tr('No money was taken?'),
      line: p.twice
          ? tr('Say how {0} got the {1} back. The visit stays paid.', [p.name, p.amount])
          : tr('{0} can then pay the {1} again. The visit stays unpaid.', [p.name, p.amount]),
      go: tr('Close it'),
      reason: true,
      reasonLabel: tr('What you found'),
      reasonMissing: tr('Say what you found, in a few words.'),
      said: p.twice
          ? tr('Closed. {0} has the {1} back.', [p.name, p.amount])
          : tr('Closed. {0} can pay again.', [p.name]),
      act: (note) async {
        try {
          await store.api.send('POST', '/payments/${Uri.encodeComponent(p.id)}/close', {'note': note});
          return null;
        } on ApiError catch (e) {
          // Somebody else, or the payment service itself, dealt with it first.
          return e.status == 409 ? null : tr('That was not saved. Try again.');
        }
      },
    );
    if (said == null || !mounted) return;
    setState(() => gone.add(p.id));
    say(context, said);
  }

  Future<void> _more(OpenPayment p) => pickAction(context, p.name, [
    if (!p.twice) (icon: 'close', label: p.closes, run: () => unawaited(_close(p))),
    (icon: 'calendar', label: p.openWords, run: () => _openVisit(p.visitId)),
  ]);

  List<Widget> _toLookInto() {
    if (open.value == null) {
      return [open.loading ? CareLoading(tr('Reading the payments'), height: 300) : _broken(open.again)];
    }
    final payments = listed;
    if (payments.isEmpty) {
      return [
        CareEmpty(
          icon: 'check',
          title: tr('Every payment is settled'),
          line: tr('A mobile payment with no answer after a day appears here, for you to look into.'),
          action: tr('See what was taken'),
          onAction: () => _tab(0),
        ),
      ];
    }
    final ways = _Ways(twice: payments.any((p) => p.twice));
    return [
      if (failed != null) ...[CareNotice(failed!, tone: CareTone.bad), const SizedBox(height: 12)],
      DayColumns(
        front: (beside) => [if (beside) ways],
        list: (beside) => [
          for (final (i, p) in payments.indexed) ...[
            if (i > 0) const SizedBox(height: 12),
            Rise(
              key: ValueKey(p.id),
              index: i < 6 ? i : 6,
              child: _OpenCard(
                p,
                first: i == 0,
                busy: busy,
                onGo: () => unawaited(p.twice ? _close(p) : _check(p)),
                onMore: () => unawaited(_more(p)),
              ),
            ),
          ],
          if (!beside) ...[const SizedBox(height: 20), ways],
        ],
      ),
    ];
  }

  /* --------------------------------------------------------------- taken */

  bool get _today => until == todayIso();

  String _dayWords(String day, {bool inside = false}) => day == todayIso()
      ? (inside ? tr('today') : tr('Today'))
      : day == ClinicClock.shiftDate(todayIso(), -1)
      ? (inside ? tr('yesterday') : tr('Yesterday'))
      : ClinicClock.day(ClinicClock.onDate(day));

  Widget _takenTop() {
    void step(int by) {
      final to = ClinicClock.shiftDate(until, by * days);
      _show(to: to.compareTo(todayIso()) > 0 ? todayIso() : to);
    }

    return ShownTop(
      tr('Payments'),
      words: days == 1 ? _dayWords(until) : tr('7 days to {0}', [_dayWords(until, inside: true)]),
      hint: tr('Change what is shown'),
      onChange: () => unawaited(_change()),
      back: days == 1 ? tr('The day before') : tr('The 7 days before'),
      next: days == 1 ? tr('The next day') : tr('The next 7 days'),
      onBack: () => step(-1),
      onNext: _today ? null : () => step(1),
      tools: [
        if (taken?.value?.payments.isNotEmpty ?? false)
          CareIconButton(
            'download',
            label: tr('Download the payments'),
            fill: context.look.card,
            onTap: saving ? null : () => unawaited(_download()),
          ),
      ],
    );
  }

  Future<void> _change() async {
    final to = await showCareSheet<({String until, int days})>(
      context,
      builder: (_) => _Ask(until: until, days: days),
    );
    if (to != null && mounted) _show(to: to.until, span: to.days);
  }

  Future<void> _download() async {
    final read = taken?.value;
    if (read == null) return;
    final format = await askFormat(
      context,
      title: tr('Download the payments'),
      line: tr('It is saved in your downloads. Visits are named by reference, never by patient.'),
      excel: tr('To count and check'),
    );
    if (format == null || !mounted) return;
    setState(() => saving = true);
    String? unitOf(String? id) => store.directory?.clinic(id)?.name;
    await download(
      context,
      format,
      takingsFile(read, unit: unitOf(store.clinicId) ?? AtriaConfig.hospital, unitOf: unitOf),
    );
    if (mounted) setState(() => saving = false);
  }

  List<Widget> _taken() {
    final read = taken?.value;
    if (read == null) {
      return [taken?.failure == null ? CareLoading(tr('Reading the payments'), height: 300) : _broken(taken!.again)];
    }
    if (read.payments.isEmpty) {
      return [
        CareEmpty(
          icon: 'wallet',
          title: tr('No payments taken'),
          line: tr(
            'Fees paid in cash at the desk and by mobile money appear here, with their totals. '
            "Cash is recorded on the patient's visit.",
          ),
          action: _today ? null : tr('Back to today'),
          onAction: () => _show(to: todayIso()),
        ),
      ];
    }
    return [
      DayColumns(
        front: (_) => [_Totals(read)],
        list: (_) => [
          for (final (i, p) in read.payments.indexed) ...[
            if (i > 0) const SizedBox(height: 10),
            Rise(
              key: ValueKey(p.id),
              index: i < 6 ? i : 6,
              child: _TakenCard(p, dated: days > 1, onOpen: () => _openVisit(p.visitId)),
            ),
          ],
        ],
      ),
    ];
  }
}

/// One to look into: whose and how much, why it is here, and the one thing to do.
class _OpenCard extends StatelessWidget {
  const _OpenCard(this.p, {required this.first, required this.busy, required this.onGo, required this.onMore});
  final OpenPayment p;

  /// The oldest, whose button is the page's one solid colour.
  final bool first;
  final String? busy;
  final VoidCallback onGo;
  final VoidCallback onMore;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final checking = busy == p.id;
    return CareCard(
      padding: const EdgeInsets.fromLTRB(18, 14, 18, 16),
      radius: 24,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const SizedBox(height: 4),
                    Text(p.name, style: Words.name(look.title, weight: 700)),
                    _Money(p.amount, [(p.why, p.twice ? look.bad : look.wait)]),
                  ],
                ),
              ),
              CareIconButton(
                'dots',
                label: tr('More for {0}', [p.name]),
                color: look.detail,
                onTap: busy == null ? onMore : null,
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            [
              tr('Asked {0}, {1}', [ClinicClock.day(p.asked), ClinicClock.time(p.asked)]),
              if (p.payer != null) tr('from {0}', [p.payer]),
            ].join(', '),
            style: Words.detail(look.detail),
          ),
          const SizedBox(height: 14),
          Semantics(
            label: p.name,
            child: CarePill(
              p.twice
                  ? p.closes
                  : checking
                  ? tr('Checking')
                  : tr('Check again'),
              kind: first ? PillKind.main : PillKind.soft,
              busy: checking,
              onTap: busy == null ? onGo : null,
            ),
          ),
        ],
      ),
    );
  }
}

/// One that came. The card opens the visit it paid for.
class _TakenCard extends StatelessWidget {
  const _TakenCard(this.p, {required this.dated, required this.onOpen});
  final TakenPayment p;
  final bool dated;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final standing = p.standing;
    final lines = [
      p.saidWhen(dated: dated),
      if (p.payer != null) tr('From {0}', [p.payer]),
      ?p.undoneWords,
    ];
    return Opacity(
      opacity: standing.counted ? 1 : .72,
      child: CareCard(
        padding: const EdgeInsets.fromLTRB(18, 14, 14, 14),
        radius: 24,
        onTap: onOpen,
        semanticLabel: [
          p.name,
          p.amount,
          p.way.label,
          if (standing != Standing.taken) standing.label,
          ...lines,
          p.openWords,
        ].join(', '),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(p.name, style: Words.name(look.title, weight: 700)),
                  _Money(p.amount, [
                    (p.way.label, null),
                    if (standing != Standing.taken)
                      (standing.label, standing == Standing.paidAgain ? look.bad : look.wait),
                  ]),
                  for (final line in lines) Text(line, style: Words.detail(look.detail)),
                ],
              ),
            ),
            const SizedBox(width: 8),
            AtriaIcon('chevronRight', size: 18, color: look.detail),
          ],
        ),
      ),
    );
  }
}

/// How much, then what else is said of it, each in the colour of its kind.
class _Money extends StatelessWidget {
  const _Money(this.amount, this.said);
  final String amount;
  final List<(String, Color?)> said;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Text.rich(
      TextSpan(
        style: Words.body(look.detail),
        children: [
          TextSpan(text: amount, style: Words.body(look.title, weight: 700)),
          for (final (words, ink) in said) ...[
            const TextSpan(text: ', '),
            TextSpan(text: words, style: ink == null ? null : Words.body(ink, weight: 700)),
          ],
        ],
      ),
    );
  }
}

/// Cash, mobile money, and the two together, in each currency taken.
class _Totals extends StatelessWidget {
  const _Totals(this.read);
  final Takings read;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(header: true, child: Text(tr('Money taken'), style: Words.name(look.title, weight: 700))),
          for (final (:label, :currency, :sum) in read.totals) ...[
            if (label == tr('Together')) ...[const SizedBox(height: 14), Container(height: 1, color: look.hair)],
            const SizedBox(height: 14),
            MergeSemantics(
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(label, style: Words.body(look.title, weight: 600)),
                        Text(count(sum.count, 'payment'), style: Words.detail(look.detail)),
                      ],
                    ),
                  ),
                  const SizedBox(width: 12),
                  Text(
                    moneyWords(sum.minor, currency)!,
                    style: Words.name(
                      label == tr('Together') ? look.onSoft : look.title,
                      weight: 700,
                    ).copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// What can be done with one, said once for all of them.
class _Ways extends StatelessWidget {
  const _Ways({required this.twice});
  final bool twice;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(header: true, child: Text(tr('What you can do'), style: Words.name(look.title, weight: 700))),
          for (final (icon, words) in [
            ('clock', tr('Check again asks the payment service. If the money came, the visit is marked paid.')),
            ('alert', tr('If the service has no record of it either, close it. The patient can then pay again.')),
            if (twice)
              ('undo', tr('Paid twice? The patient is owed the second amount. Close it once they have it back.')),
          ]) ...[
            const SizedBox(height: 12),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                AtriaIcon(icon, size: 20, color: look.onSoft),
                const SizedBox(width: 12),
                Expanded(child: Text(words, style: Words.body(look.detail))),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

/// Which day, and whether the six before it as well.
class _Ask extends StatefulWidget {
  const _Ask({required this.until, required this.days});
  final String until;
  final int days;

  @override
  State<_Ask> createState() => _AskState();
}

class _AskState extends State<_Ask> {
  late String until = widget.until;
  late int days = widget.days;

  @override
  Widget build(BuildContext context) => CareSheet(
    icon: 'wallet',
    title: tr('What to show'),
    line: tr('One day, or that day and the six before it.'),
    pills: [
      CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(context).pop()),
      CarePill(tr('Show the payments'), onTap: () => Navigator.of(context).pop((until: until, days: days))),
    ],
    children: [
      ChoiceLine(
        tr('How long'),
        options: [(1, tr('One day')), (7, tr('7 days'))],
        value: days,
        onPick: (n) => setState(() => days = n),
      ),
      const SizedBox(height: 18),
      CarePressField(
        label: days == 1 ? tr('Which day') : tr('Up to'),
        icon: 'calendar',
        words: until == todayIso() ? tr('Today') : ClinicClock.long(ClinicClock.onDate(until)),
        onTap: () async {
          final picked = await pickCareDate(
            context,
            value: until,
            first: ClinicClock.shiftDate(todayIso(), -3650),
            last: todayIso(),
            title: tr('Which day'),
          );
          if (picked != null) setState(() => until = picked);
        },
      ),
    ],
  );
}
