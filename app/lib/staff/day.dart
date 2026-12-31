import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/search.dart';
import '../ui/widgets.dart' show Rise;
import 'data.dart';
import 'day_rules.dart';
import 'density_rules.dart' show Range;
import 'range_menu.dart';

/// What the day pages of the console share, as web/src/staff/dayParts.tsx:
/// reading the day and recording on it, the head with its day tiles, and a
/// card for one visit.

String todayIso() => ClinicClock.isoDate(DateTime.now());

/// What is recorded about a visit from a list of them.
enum DayAction {
  arrive('arrive', 'ARRIVED'),
  missed('no-show', 'NO_SHOW'),
  start('start', 'IN_CONSULTATION'),
  complete('complete', 'COMPLETED');

  const DayAction(this.path, this.after);
  final String path;

  /// How the visit stands once it is recorded.
  final String after;

  String said(String name) => switch (this) {
    arrive => tr('{0} is here.', [name]),
    missed => tr('{0} is recorded as not having come.', [name]),
    start => tr('Consultation with {0} started.', [name]),
    complete => tr('Visit with {0} completed.', [name]),
  };
}

/// One day of visits for the signed-in person, and what they record on it.
class StaffDay extends ChangeNotifier {
  StaffDay(this.store, {String? date, this.clinician, this.show}) : date = date ?? todayIso() {
    live = LiveRead(store.api, _read)..addListener(notifyListeners);
    store.addListener(_changed);
    _revision = store.revision;
  }
  final StaffStore store;

  String date;

  /// The clinician whose visits alone are shown.
  String? clinician;

  /// The list open, by its name; null is the first.
  String? show;

  /// The visit read beside the list, where there is room for both.
  String? open;
  String words = '';

  late final LiveRead<Schedule> live;
  late int _revision;
  bool _gone = false;

  /// What was just recorded, shown at once and dropped when the day is read again.
  final _moved = <String, String>{};

  /// The visit being recorded, and why the last one could not be.
  String? busy;
  String? wrong;

  bool get today => date == todayIso();
  bool get ahead => date.compareTo(todayIso()) > 0;

  Future<Schedule> _read() async {
    final found = await store.schedule(date);
    _moved.clear();
    return found;
  }

  void _changed() {
    if (store.revision != _revision) {
      _revision = store.revision;
      unawaited(live.read());
    }
    notifyListeners();
  }

  List<Appointment> get visits => [
    for (final v in live.value?.appointments ?? const <Appointment>[])
      _moved[v.id] == null ? v : Appointment({...v.raw, 'state': _moved[v.id]}),
  ];

  String nameOf(Appointment visit) => live.value?.nameOf(visit) ?? tr('Patient');

  void go({String? date, String? show, String? clinician, bool everyone = false}) {
    if (date != null && date != this.date) {
      this.date = date;
      this.show = null;
      words = '';
      live.again();
    } else {
      this.show = show;
    }
    this.clinician = everyone ? null : clinician ?? this.clinician;
    open = null;
    notifyListeners();
  }

  void search(String words) {
    this.words = words;
    notifyListeners();
  }

  void pick(Appointment visit) {
    open = visit.id;
    notifyListeners();
  }

  /// The visits that answer to what is searched for, whoever they are with.
  List<Appointment> matching(Iterable<Appointment> visits) {
    final dir = store.directory;
    return [
      for (final v in visits)
        if (rank(
              [
                nameOf(v),
                v.reference,
                dir?.clinician(v.clinicianId)?.name,
                dir?.type(v.typeId)?.name,
              ].nonNulls.join(' '),
              words,
            ) >
            0)
          v,
    ];
  }

  Future<void> record(BuildContext context, Appointment visit, DayAction action) async {
    busy = visit.id;
    wrong = null;
    notifyListeners();
    try {
      await store.api.send('POST', '/appointments/${Uri.encodeComponent(visit.id)}/${action.path}');
      if (_gone) return;
      _moved[visit.id] = action.after;
      unawaited(HapticFeedback.mediumImpact());
      if (context.mounted) say(context, action.said(nameOf(visit)));
    } on ApiError catch (e) {
      if (_gone) return;
      wrong = e.status == 0 ? tr('That did not go through. Try again.') : sentence(e.message);
    }
    busy = null;
    notifyListeners();
    // It may have gone through all the same: the day as it stands says which.
    unawaited(live.read());
  }

  @override
  void dispose() {
    _gone = true;
    store.removeListener(_changed);
    live.dispose();
    super.dispose();
  }
}

/// The frame of a day page: its head, then what the role shows of the day.
class DayPage extends StatelessWidget {
  const DayPage({super.key, required this.day, required this.head, required this.children});
  final StaffDay day;
  final Widget head;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final tablet = context.isTablet;
    final side = tablet ? 24.0 : 16.0;
    return RefreshIndicator(
      color: context.look.next,
      onRefresh: day.live.read,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(side, tablet ? 20 : 14, side, tablet ? 40 : 124),
        children: [
          head,
          const SizedBox(height: 14),
          if (day.wrong != null) ...[CareNotice(day.wrong!, tone: CareTone.bad), const SizedBox(height: 14)],
          if (day.live.value == null)
            day.live.failure == null
                ? CareLoading(tr('Loading the day'), height: 300)
                : CareEmpty(
                    icon: 'calendar',
                    title: tr('The day could not be loaded'),
                    line: tr('Check your connection and try again.'),
                    action: tr('Try again'),
                    onAction: day.live.again,
                  )
          else
            ...children,
        ],
      ),
    );
  }
}

/// The name of a console page, what can be done from anywhere on it, and a
/// line under it with ways on.
class StaffTop extends StatelessWidget {
  const StaffTop(this.title, {super.key, this.line, this.tools = const [], this.links = const []});
  final String title;
  final String? line;
  final List<Widget> tools;
  final List<Widget> links;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Row(
            children: [
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(left: 4),
                  child: Semantics(
                    header: true,
                    // One long word is drawn smaller rather than broken in two.
                    child: title.contains(' ')
                        ? Text(title, style: Words.title(look.title))
                        : FittedBox(
                            fit: BoxFit.scaleDown,
                            alignment: Alignment.centerLeft,
                            child: Text(title, style: Words.title(look.title)),
                          ),
                  ),
                ),
              ),
              for (final tool in tools) ...[const SizedBox(width: 6), tool],
            ],
          ),
        ),
        if (line != null || links.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(left: 4),
            child: Row(
              children: [
                Expanded(child: Text(line ?? '', style: Words.body(look.detail))),
                if (links.isNotEmpty) const SizedBox(width: 10),
                ...links,
              ],
            ),
          ),
      ],
    );
  }
}

/// The round button that starts something new, beside a page's name.
class AddButton extends StatelessWidget {
  const AddButton(this.label, {super.key, required this.onTap});
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) =>
      CareIconButton('plus', label: label, color: context.look.onNext, fill: context.look.next, onTap: onTap);
}

/// The head of a day: the day by its name, the ways to another, the search and
/// booking, then the day tiles.
class DayHead extends StatefulWidget {
  const DayHead({super.key, required this.day, this.line, this.onClinician});
  final StaffDay day;

  /// The day in a few words, in place of its date: the tiles say that.
  final String? line;

  /// Given where somebody else's visits can be looked for: what a clinician found leads to.
  final ValueChanged<Clinician>? onClinician;

  @override
  State<DayHead> createState() => _DayHeadState();
}

class _DayHeadState extends State<DayHead> {
  final search = TextEditingController();
  bool searching = false;

  @override
  void didUpdateWidget(DayHead old) {
    super.didUpdateWidget(old);
    // Another day, or a list opened from the page, starts with nothing searched for.
    if (widget.day.words.isEmpty && search.text.isNotEmpty) search.clear();
  }

  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  Future<void> _pickDay() async {
    final picked = await pickCareDate(
      context,
      value: widget.day.date,
      first: ClinicClock.shiftDate(todayIso(), -730),
      last: ClinicClock.shiftDate(todayIso(), 365),
      title: tr('Pick a day'),
    );
    if (picked != null) widget.day.go(date: picked);
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final day = widget.day;
    final store = day.store;
    final name = ClinicClock.day(ClinicClock.onDate(day.date));
    final onClinician = widget.onClinician;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        StaffTop(
          day.today ? tr('Today') : name,
          line: widget.line ?? (day.today ? name : null),
          tools: [
            if (onClinician != null)
              CareIconButton(
                searching ? 'close' : 'search',
                label: searching ? tr('Close the search') : tr('Search'),
                fill: look.card,
                onTap: () {
                  search.clear();
                  day.search('');
                  setState(() => searching = !searching);
                },
              ),
            CareIconButton('calendar', label: tr('Pick a day'), fill: look.card, onTap: () => unawaited(_pickDay())),
            if (store.books) AddButton(tr('Book a visit'), onTap: () => context.push('/console/book')),
          ],
          links: [
            if (!day.today) CareLink(tr('Today'), onTap: () => day.go(date: todayIso())),
            RangeMenu(Range.day, date: day.date, clinician: day.clinician),
          ],
        ),
        AnimatedSize(
          duration: AtriaMotion.spatialDefaultDuration,
          curve: AtriaMotion.spatialDefault,
          alignment: Alignment.topCenter,
          child: !searching || onClinician == null
              ? const SizedBox(width: double.infinity)
              : Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: SearchSuggest(
                    controller: search,
                    autofocus: true,
                    placeholder: tr('Patient, clinician or reference'),
                    onChanged: day.search,
                    groups: [
                      SuggestionGroup(
                        id: 'clinicians',
                        label: tr('Clinicians'),
                        icon: 'user',
                        items: [
                          for (final c in store.clinicians)
                            Suggestion(
                              id: c.id,
                              label: c.name,
                              match: [c.givenName, c.familyName].nonNulls.join(' '),
                              hint: tr('Show only their visits'),
                              onPick: () {
                                search.clear();
                                day.search('');
                                setState(() => searching = false);
                                onClinician(c);
                              },
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
        ),
        const SizedBox(height: 10),
        DayTiles(
          date: day.date,
          onPick: (date) => day.go(date: date),
        ),
      ],
    );
  }
}

/// The days around the one shown, each its own tile, a week at a time. The
/// weeks either side are a swipe away, and on a tablet an arrow away too.
class DayTiles extends StatefulWidget {
  const DayTiles({super.key, required this.date, required this.onPick});
  final String date;
  final ValueChanged<String> onPick;

  @override
  State<DayTiles> createState() => _DayTilesState();
}

class _DayTilesState extends State<DayTiles> {
  /// The week the first date is in stands far from either end.
  static const _middle = 520;
  static const _gap = 6.0;
  late final String _monday = mondayOf(widget.date);
  late final _pages = PageController(initialPage: _middle);
  int _at = _middle;

  @override
  void didUpdateWidget(DayTiles old) {
    super.didUpdateWidget(old);
    if (old.date == widget.date) return;
    final weeks = DateTime.parse(mondayOf(widget.date)).difference(DateTime.parse(_monday)).inDays / 7;
    final to = _middle + weeks.round();
    if (to != _at && _pages.hasClients) _turn(to);
  }

  void _turn(int page) => unawaited(
    _pages.animateToPage(page, duration: AtriaMotion.spatialDefaultDuration, curve: AtriaMotion.spatialDefault),
  );

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final today = todayIso();
    final height = 16 + MediaQuery.textScalerOf(context).scale(36);
    Widget tile(String day) {
      final on = day == widget.date;
      final at = ClinicClock.onDate(day);
      final ink = on ? look.card : look.title;
      return Semantics(
        selected: on,
        child: Pressable(
          onTap: () => widget.onPick(day),
          radius: 18,
          scale: .94,
          ink: on ? look.card : look.next,
          semanticLabel: '${ClinicClock.long(at)}${day == today ? tr(', today') : ''}',
          builder: (context, pressed) => AnimatedContainer(
            duration: AtriaMotion.spatialFastDuration,
            curve: AtriaMotion.spatialFast,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: on ? look.navy : look.card,
              borderRadius: BorderRadius.circular(pressed ? 12 : (on ? 24 : 18)),
              // Always a line, faded rather than removed, so the spring has two alike to go between.
              border: Border.all(
                color: day == today && !on ? look.nextInk : look.nextInk.withValues(alpha: 0),
                width: 1.5,
              ),
            ),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                FittedBox(
                  child: Text(
                    ClinicClock.weekday(at),
                    style: Words.small(on ? ink.withValues(alpha: .8) : look.detail).copyWith(height: 1.2),
                  ),
                ),
                Text(
                  '${DateTime.parse(day).day}',
                  style: Words.name(ink, weight: 700).copyWith(fontSize: 16, height: 1.25),
                ),
              ],
            ),
          ),
        ),
      );
    }

    final weeks = SizedBox(
      height: height,
      child: PageView.builder(
        controller: _pages,
        clipBehavior: Clip.none,
        onPageChanged: (page) => _at = page,
        itemBuilder: (context, page) {
          final monday = ClinicClock.shiftDate(_monday, 7 * (page - _middle));
          return Padding(
            padding: const EdgeInsets.symmetric(horizontal: _gap / 2),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (var i = 0; i < 7; i++) ...[
                  if (i > 0) const SizedBox(width: _gap),
                  Expanded(child: tile(ClinicClock.shiftDate(monday, i))),
                ],
              ],
            ),
          );
        },
      ),
    );
    return Semantics(
      container: true,
      label: tr('Days'),
      child: ClipRect(
        clipper: const _Sides(),
        child: context.isTablet
            ? Row(
                children: [
                  CareIconButton('chevronLeft', label: tr('Previous week'), onTap: () => _turn(_at - 1)),
                  const SizedBox(width: 4),
                  Expanded(
                    child: ClipRect(clipper: const _Sides(), child: weeks),
                  ),
                  const SizedBox(width: 4),
                  CareIconButton('chevronRight', label: tr('Next week'), onTap: () => _turn(_at + 1)),
                ],
              )
            : weeks,
      ),
    );
  }
}

/// Cuts a sliding row at its sides only, so a tile may spring past its top.
class _Sides extends CustomClipper<Rect> {
  const _Sides();
  @override
  Rect getClip(Size size) => Rect.fromLTRB(0, -8, size.width, size.height + 8);
  @override
  bool shouldReclip(_Sides old) => false;
}

Color toneInk(Look look, Tone tone) => switch (tone) {
  Tone.awaiting => look.wait,
  Tone.confirmed => look.good,
  Tone.cancelled => look.bad,
  Tone.neutral => look.detail,
};

/// One visit in a list: when, who, with whom, how it stands in a word, and
/// the one thing recorded from here. The card opens the visit; what is
/// recorded is a button beside it, so neither press is a miss for the other.
class DayVisit extends StatelessWidget {
  const DayVisit({
    super.key,
    required this.visit,
    required this.name,
    required this.detail,
    required this.onOpen,
    this.standing,
    this.on = false,
    this.busy,
    this.act,
    this.onAct,
    this.onAnswer,
    this.lead,
    this.marks = const [],
    this.onMore,
  });
  final Appointment visit;
  final String name;

  /// What stands before the name in place of the time: a place in the queue.
  final String? lead;

  /// What else stands out about it, each in the colour of its kind.
  final List<(String, Tone)> marks;

  /// The rest of what can be done about it, behind three dots.
  final VoidCallback? onMore;

  /// With whom or where, then for what.
  final List<String?> detail;
  final ({String text, Tone tone})? standing;
  final bool on;

  /// The visit being recorded, this one or another.
  final String? busy;

  /// Null for a visit the reader may not open.
  final VoidCallback? onOpen;

  /// The one thing recorded from the list, such as "Arrived".
  final String? act;
  final VoidCallback? onAct;

  /// Given where the card itself asks whether they came.
  final ValueChanged<bool>? onAnswer;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final working = busy == visit.id;
    final time = lead ?? ClinicClock.time(visit.startAt);
    final lines = detail.nonNulls.where((d) => d.isNotEmpty).toList();
    // Doing one thing at a time: the others wait, and keep their place.
    VoidCallback? free(VoidCallback? run) => busy == null ? run : null;
    return CareCard(
      padding: EdgeInsets.zero,
      radius: 24,
      on: on ? look.nextInk : null,
      child: LayoutBuilder(
        builder: (context, box) {
          final roomy = box.maxWidth >= 540;
          final scale = MediaQuery.textScalerOf(context).scale(1);
          // Under the words where they would be left with too little.
          final taken = 124 * scale + (onMore == null ? 0 : 40);
          final under = act != null && box.maxWidth - taken < 64 * scale + (onMore == null ? 120 : 100);
          final arrived = act == null
              ? null
              : CarePill(
                  act!,
                  icon: roomy ? 'checkMark' : null,
                  kind: PillKind.soft,
                  expand: under,
                  busy: working,
                  onTap: free(onAct),
                );
          final said = <Widget>[
            for (final (i, line) in lines.indexed)
              // What it is for is on the visit; a long list needs who and with whom.
              // A place in the queue says what is owed as well.
              if (i == 0 || roomy || lead != null) Text(line, style: Words.detail(look.detail)),
            for (final (text, tone) in [if (standing != null) (standing!.text, standing!.tone), ...marks])
              Text(text, style: Words.detail(toneInk(look, tone), weight: 700)),
          ];
          final more = onMore == null
              ? null
              : CareIconButton('dots', label: tr('More for {0}', [name]), color: look.detail, onTap: free(onMore));
          final opens = Pressable(
            onTap: onOpen,
            radius: 24,
            scale: .985,
            ink: look.next,
            semanticLabel: [
              lead == null ? time : tr('Place {0}', [lead]),
              name,
              ...lines,
              standing?.text,
              for (final (text, _) in marks) text,
            ].nonNulls.join(', '),
            builder: (context, _) => ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 72),
              child: Padding(
                padding: EdgeInsets.fromLTRB(roomy ? 20 : 16, 12, arrived == null && more == null ? 16 : 8, 12),
                child: Row(
                  children: [
                    SizedBox(
                      width: MediaQuery.textScalerOf(context).scale(lead == null ? 50 : 26),
                      child: Text(
                        time,
                        softWrap: false,
                        style: Words.name(
                          look.onSoft,
                          weight: 700,
                        ).copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
                      ),
                    ),
                    SizedBox(width: roomy ? 16 : 10),
                    Expanded(
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(name, style: Words.name(look.title, weight: 700)),
                          if (said.isNotEmpty) Wrap(spacing: 14, runSpacing: 1, children: said),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if ((arrived == null || under) && more == null)
                opens
              else
                Row(
                  children: [
                    Expanded(child: opens),
                    if (arrived != null && !under)
                      Padding(
                        padding: EdgeInsets.only(right: more == null ? 12 : 2),
                        child: Semantics(label: name, child: arrived),
                      ),
                    if (more != null) Padding(padding: const EdgeInsets.only(right: 6), child: more),
                  ],
                ),
              if (under) Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 14), child: arrived),
              if (onAnswer != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
                  child: CarePills(
                    pills: [
                      CarePill(tr('They came'), kind: PillKind.soft, busy: working, onTap: free(() => onAnswer!(true))),
                      CarePill(tr('Did not come'), kind: PillKind.soft, onTap: free(() => onAnswer!(false))),
                    ],
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}

/// The page's one strong card: a visit with something to do about it, on the
/// statement's blue. With nothing to do about it, it is pale.
class NowCard extends StatelessWidget {
  const NowCard({
    super.key,
    required this.day,
    required this.visit,
    required this.what,
    required this.pills,
    this.own = false,
  });
  final StaffDay day;
  final Appointment visit;

  /// What it is waiting for, and when.
  final String what;
  final List<CarePill> pills;

  /// The reader is the clinician: how long they have, in place of their own name.
  final bool own;

  @override
  Widget build(BuildContext context) {
    final dir = day.store.directory;
    final calm = pills.isEmpty;
    final line = [
      placeOrDoctor(day.store, visit, own: own),
      dir?.type(visit.typeId)?.name,
      if (own) tr('{0} min', [minutesOf(visit)]),
    ].nonNulls.join(' · ');
    return CareStatement(
      eyebrow: what,
      title: day.nameOf(visit),
      standing: calm ? Standing.off : Standing.on,
      facts: [Text(line, style: Words.body(calm ? context.look.detail : quietOnStatement))],
      actions: [
        Expanded(
          child: CarePills(
            pills: [
              ...pills,
              CarePill(
                tr('Open visit'),
                kind: calm ? PillKind.soft : PillKind.quietOnStatement,
                onTap: () => openVisit(context, visit),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// Whom a visit is with, for a list: a place in the queue has nobody named yet (FR-BKG-11).
String? placeOrDoctor(StaffStore store, Appointment visit, {bool own = false}) {
  if (visit.sessionId != null) return tr('Place {0}', [visit.position ?? '']).trim();
  return own ? null : store.directory?.clinician(visit.clinicianId)?.name;
}

void openVisit(BuildContext context, Appointment visit) =>
    unawaited(context.push('/console/visits/${Uri.encodeComponent(visit.id)}'));

/// The two answers to whether somebody came, on the strong card.
List<CarePill> cameOrNot(BuildContext context, StaffDay day, Appointment visit) => [
  CarePill(
    tr('They came'),
    icon: 'checkMark',
    kind: PillKind.onStatement,
    busy: day.busy == visit.id,
    onTap: day.busy == null ? () => unawaited(day.record(context, visit, DayAction.arrive)) : null,
  ),
  CarePill(
    tr('Did not come'),
    kind: PillKind.quietOnStatement,
    onTap: day.busy == null ? () => unawaited(day.record(context, visit, DayAction.missed)) : null,
  ),
];

CarePill recordPill(BuildContext context, StaffDay day, Appointment visit, String label, DayAction action) => CarePill(
  label,
  icon: 'checkMark',
  kind: PillKind.onStatement,
  busy: day.busy == visit.id,
  onTap: day.busy == null ? () => unawaited(day.record(context, visit, action)) : null,
);

/// The day in numbers: how many are booked, and of the rest those there are any of.
class DayCounts extends StatelessWidget {
  const DayCounts(this.visits, {super.key, required this.ahead});
  final List<Appointment> visits;

  /// Nobody has come to, or missed, a day that is still ahead.
  final bool ahead;

  @override
  Widget build(BuildContext context) {
    final n = countDay(visits);
    return Semantics(
      container: true,
      label: tr('The day in numbers'),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
        child: Wrap(
          spacing: 14,
          runSpacing: 2,
          children: [
            for (final said in [
              tr('{0} booked', [n.booked]),
              if (!ahead && n.arrived > 0) tr('{0} arrived', [n.arrived]),
              if (!ahead && n.waiting > 0) tr('{0} waiting', [n.waiting]),
              if (!ahead && n.missed > 0) tr('{0} did not come', [n.missed]),
            ])
              Text(said, style: Words.detail(context.look.detail, weight: 600)),
          ],
        ),
      ),
    );
  }
}

/// What is left to settle, in one amber line that leads there.
class SettleLine extends StatelessWidget {
  const SettleLine(this.words, {super.key, required this.onTap});
  final String words;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Pressable(
      onTap: onTap,
      radius: 24,
      ink: look.wait,
      semanticLabel: words,
      builder: (context, pressed) => AnimatedContainer(
        duration: AtriaMotion.spatialFastDuration,
        curve: AtriaMotion.spatialFast,
        constraints: const BoxConstraints(minHeight: 48),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        decoration: BoxDecoration(color: look.waitSoft, borderRadius: BorderRadius.circular(pressed ? 14 : 24)),
        child: Row(
          children: [
            AtriaIcon('alert', size: 20, color: look.wait),
            const SizedBox(width: 12),
            Expanded(child: Text(words, style: Words.body(look.wait, weight: 700))),
            AtriaIcon('chevronRight', size: 18, color: look.wait),
          ],
        ),
      ),
    );
  }
}

/// What the list is narrowed to, pressed to see everyone again.
class NarrowedTo extends StatelessWidget {
  const NarrowedTo(this.name, {super.key, required this.onClear, this.every = 'Show every clinician'});
  final String name;
  final String every;
  final VoidCallback onClear;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Align(
      alignment: Alignment.centerLeft,
      child: Pressable(
        onTap: onClear,
        radius: 22,
        ink: look.next,
        semanticLabel: '$name. ${tr(every)}',
        builder: (context, _) => Container(
          constraints: const BoxConstraints(minHeight: 44),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          decoration: BoxDecoration(color: look.soft, borderRadius: BorderRadius.circular(22)),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Flexible(child: Text(name, style: Words.detail(look.onSoft, weight: 700))),
              const SizedBox(width: 9),
              AtriaIcon('close', size: 14, color: look.onSoft),
            ],
          ),
        ),
      ),
    );
  }
}

/// A card that opens one thing: what it is, and a line about it. The mark is
/// amber for what asks for a person, and plain for the rest.
class OpenRow extends StatelessWidget {
  const OpenRow({
    super.key,
    this.icon,
    this.face,
    required this.title,
    required this.line,
    required this.onTap,
    this.plain = false,
  });
  final String? icon;

  /// Somebody's initials, in place of an icon.
  final String? face;
  final String title;
  final String line;
  final bool plain;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareRow(
      leading: CareFace(
        words: face,
        icon: icon,
        size: 46,
        fill: plain ? look.soft : look.waitSoft,
        ink: plain ? look.onSoft : look.wait,
      ),
      title: title,
      detail: line,
      onTap: onTap,
    );
  }
}

/// How full a day is, or how much of it is done.
class LoadBar extends StatelessWidget {
  const LoadBar(this.share, {super.key, required this.label});
  final double share;
  final String label;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final part = share.clamp(0.0, 1.0);
    return Semantics(
      label: label,
      value: '${(part * 100).round()}%',
      child: ClipRRect(
        borderRadius: BorderRadius.circular(4),
        child: ColoredBox(
          color: look.hair,
          child: SizedBox(
            height: 8,
            width: double.infinity,
            child: TweenAnimationBuilder(
              tween: Tween(begin: 0.0, end: part),
              duration: MediaQuery.disableAnimationsOf(context) ? Duration.zero : AtriaMotion.spatialSlowDuration,
              curve: Curves.easeOutCubic,
              builder: (context, at, _) => FractionallySizedBox(
                alignment: Alignment.centerLeft,
                widthFactor: at,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: part >= nearlyFull ? look.waitMark : look.next,
                    borderRadius: BorderRadius.circular(4),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Somebody's day or week: who they are, how it stands, and how full it is.
class LoadCard extends StatelessWidget {
  const LoadCard({
    super.key,
    required this.face,
    required this.name,
    required this.left,
    required this.right,
    required this.onTap,
    this.line,
    this.standing,
    this.share,
    this.shareLabel = '',
    this.quiet = false,
    this.on = false,
  });
  final String face;
  final String name;
  final String? line;
  final (String, Tone)? standing;
  final String left;
  final String right;
  final double? share;
  final String shareLabel;

  /// Not working, or with nobody booked.
  final bool quiet;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Semantics(
      selected: on,
      child: CareCard(
        onTap: onTap,
        radius: 24,
        on: on ? look.nextInk : null,
        padding: const EdgeInsets.fromLTRB(16, 16, 18, 18),
        semanticLabel: [
          name,
          line,
          standing?.$1,
          left,
          right,
          if (share != null) tr('{0}% full', [(share! * 100).round()]),
        ].nonNulls.join(', '),
        child: Column(
          children: [
            Row(
              children: [
                CareFace(words: face, size: 46, fill: quiet ? look.ground : null, ink: quiet ? look.detail : null),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(name, style: Words.name(look.title, weight: 700)),
                      Wrap(
                        spacing: 10,
                        children: [
                          if (line != null) Text(line!, style: Words.detail(look.detail)),
                          if (standing case (final said, final tone))
                            Text(said, style: Words.detail(toneInk(look, tone), weight: 700)),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(child: Text(left, style: Words.detail(look.detail))),
                const SizedBox(width: 10),
                Text(right, style: Words.detail(look.title, weight: 700)),
              ],
            ),
            if (share != null) ...[const SizedBox(height: 10), LoadBar(share!, label: shareLabel)],
          ],
        ),
      ),
    );
  }
}

/// Where a day page stands its strong card beside the list rather than over it.
const besideFrom = 860.0;

/// The strong card and the list: beside each other where there is room for
/// both, or the card first and the list under it.
class DayColumns extends StatelessWidget {
  const DayColumns({super.key, required this.front, required this.list});

  /// Given whether they stand beside each other.
  final List<Widget> Function(bool beside) front;
  final List<Widget> Function(bool beside) list;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final beside = box.maxWidth >= besideFrom;
      final (first, rest) = (front(beside), list(beside));
      Widget column(List<Widget> children) =>
          Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children);
      if (first.isEmpty || rest.isEmpty) return column([...first, ...rest]);
      if (!beside) return column([...first, const SizedBox(height: 14), ...rest]);
      return Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(flex: 11, child: column(rest)),
          const SizedBox(width: 20),
          Expanded(flex: 9, child: column(first)),
        ],
      );
    },
  );
}

/// Said where the day has nobody in it.
String nobodyOn(StaffDay day) => day.today
    ? tr("Today's visits will be listed here")
    : tr('Nobody is booked on {0}', [ClinicClock.day(ClinicClock.onDate(day.date))]);

/// Nobody that day answers to what was searched for.
class NoMatch extends StatelessWidget {
  const NoMatch(this.words, {super.key});
  final String words;

  @override
  Widget build(BuildContext context) => CareEmpty(
    icon: 'search',
    title: tr('No visit on this day matches "{0}"', [words.trim()]),
    line: tr('They may be booked on another day, or not yet on the register.'),
    action: tr('Look in the register'),
    onAction: () => context.go('/console/patients'),
  );
}

/// Visits on one page before the rest are paged.
const _rows = 50;

/// The cards of a day, each apart from the next, a page at a time.
class PagedDay extends StatefulWidget {
  const PagedDay({super.key, required this.visits, required this.card});
  final List<Appointment> visits;
  final Widget Function(Appointment visit) card;

  @override
  State<PagedDay> createState() => _PagedDayState();
}

class _PagedDayState extends State<PagedDay> {
  int page = 0;

  @override
  Widget build(BuildContext context) {
    final pages = Pages(widget.visits, _rows, page);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (i, visit) in pages.shown.indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          Rise(key: ValueKey(visit.id), index: i < 8 ? 1 + i ~/ 2 : 4, child: widget.card(visit)),
        ],
        if (pages.pages > 1)
          Pager.of(
            pages,
            onPrevious: () => setState(() => page = pages.page - 1),
            onNext: () => setState(() => page = pages.page + 1),
          ),
      ],
    );
  }
}

/// How a visit was booked, as the desk says it.
String? channelOf(Appointment visit) => switch (visit.channel) {
  'ONLINE' || 'WEB' || null => tr('Online'),
  'APP' => tr('In the app'),
  'PHONE' => tr('By phone'),
  'WALK_IN' => tr('At the desk'),
  'REFERRAL' => tr('By referral'),
  _ => null,
};

/// What the desk looks up about the visit on the strong card.
class DayFacts extends StatelessWidget {
  const DayFacts({super.key, required this.day, required this.visit});
  final StaffDay day;
  final Appointment visit;

  @override
  Widget build(BuildContext context) {
    String at(DateTime i) => '${ClinicClock.day(i)}, ${ClinicClock.time(i)}';
    final reminder = reminderAt(visit, day.store.directory?.reminderLeadHours ?? 24);
    return CareFacts(
      title: tr('The booking'),
      facts: [
        (tr('Reference'), visit.reference),
        (tr('Booked'), [channelOf(visit), at(visit.createdAt)].nonNulls.join(' · ')),
        if (groupOf(visit) == DeskGroup.due)
          (
            tr('Text reminder'),
            reminder == null
                ? tr('None, booked after it was due')
                : reminder.isAfter(DateTime.now())
                ? tr('Goes out {0}', [at(reminder)])
                : tr('Was due {0}', [at(reminder)]),
          ),
      ],
    );
  }
}

/// The rest of what can be done about somebody, behind three dots.
Future<void> pickAction(
  BuildContext context,
  String name,
  List<({String icon, String label, VoidCallback run})> actions, {
  String icon = 'user',
  String line = 'What happened, or what should change.',
}) async {
  final run = await showCareSheet<VoidCallback>(
    context,
    builder: (sheet) => CareSheet(
      icon: icon,
      title: name,
      line: tr(line),
      pills: [CarePill(tr('Close'), kind: PillKind.soft, onTap: () => Navigator.of(sheet).pop())],
      children: [
        for (final (i, action) in actions.indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          CareRow(
            icon: action.icon,
            title: action.label,
            fill: sheet.look.ground,
            onTap: () => Navigator.of(sheet).pop(action.run),
          ),
        ],
      ],
    ),
  );
  if (context.mounted) run?.call();
}
