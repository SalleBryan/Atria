import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/booking.dart' show unsentText;
import '../patient/data.dart' show ClinicClock, all;
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_page.dart';

/// Somebody on the register, as a list or a record carries them.
class RegisterEntry {
  RegisterEntry(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['patientProfileId'] as String;
  String? get given => raw['givenName'] as String?;
  String? get family => raw['familyName'] as String?;
  String get name {
    final both = [given, family].nonNulls.join(' ').trim();
    return both.isEmpty ? tr('Unnamed patient') : both;
  }

  String? get phone => raw['phoneE164'] as String?;
  String? get number => raw['patientNumber'] as String?;
  String? get born => raw['dateOfBirth'] as String?;
  bool get hasAccount => raw['hasAccount'] == true;

  /// "DEM-000120, +1 202 555 1100, 34 years", for telling two people apart.
  /// The age stays on one line.
  String get about => [number, phoneShown(phone), age(born)?.replaceAll(' ', '\u00A0')].nonNulls.join(', ');
}

/// Whole years on a date, or null when the birthday is not known.
int? yearsOld(String? born, [DateTime? now]) {
  final d = DateTime.tryParse(born ?? '');
  if (d == null) return null;
  final on = now ?? DateTime.now();
  return on.year - d.year - (on.month < d.month || (on.month == d.month && on.day < d.day) ? 1 : 0);
}

/// "34 years", from a date of birth.
String? age(String? born, [DateTime? now]) => switch (yearsOld(born, now)) {
  null => null,
  < 1 => tr('Under 1'),
  1 => tr('1 year'),
  final int years => tr('{0} years', [years]),
};

/// "2 April 1990", by the hospital's clock.
String dated(DateTime at) => '${int.parse(ClinicClock.date(at))} ${ClinicClock.monthYear(at)}';

/// A number as people read it out: "+237 6 91 23 45 67".
String phoneShown(String? phone) {
  if (phone == null || phone.isEmpty) return tr('No phone');
  final home = RegExp(r'^\+237(\d)(\d{2})(\d{2})(\d{2})(\d{2})$').firstMatch(phone);
  if (home != null) return '+237 ${[for (var i = 1; i <= 5; i++) home[i]].join(' ')}';
  final american = RegExp(r'^\+1(\d{3})(\d{3})(\d{4})$').firstMatch(phone);
  return american == null ? phone : '+1 ${american[1]} ${american[2]} ${american[3]}';
}

/// A number on the register as the phone field holds it: at home, without its code.
String phoneTyped(String? phone) =>
    phone != null && phone.startsWith('+237') ? phoneShown(phone).substring(5) : phone ?? '';

/// The orders the register can be read in, as the API names them.
Map<String, String> get registerOrders => {
  'date_desc': tr('Newest first'),
  'date_asc': tr('Oldest first'),
  'name_asc': tr('Name, A to Z'),
  'name_desc': tr('Name, Z to A'),
};

/// The register's search (FR-STF-06): asked as the desk types, from two
/// letters or digits on. An answer to an earlier question is dropped.
class RegisterSearch extends ChangeNotifier {
  RegisterSearch(this.api, {this.everyone = false}) {
    if (everyone) unawaited(_ask());
  }
  final Api api;

  /// With nothing typed, the whole register rather than nobody.
  final bool everyone;

  String words = '';
  String order = registerOrders.keys.first;

  /// Who was found, for [of]; null while nothing has been asked.
  List<RegisterEntry>? found;
  String of = '';

  /// More match than were sent.
  bool more = false;
  bool busy = false;
  String? failure;

  Timer? _wait;
  int _asked = 0;
  bool _gone = false;

  bool get tooShort => words.trim().length == 1;

  void type(String text) {
    words = text;
    failure = null;
    _wait?.cancel();
    if (tooShort || (text.trim().isEmpty && !everyone)) {
      _asked++;
      found = null;
      busy = false;
    } else {
      busy = true;
      _wait = Timer(const Duration(milliseconds: 300), () => unawaited(_ask()));
    }
    notifyListeners();
  }

  void sort(String by) {
    order = by;
    again();
  }

  void again() {
    failure = null;
    busy = true;
    notifyListeners();
    unawaited(_ask());
  }

  Future<void> _ask() async {
    final mine = ++_asked;
    final asked = words.trim();
    busy = true;
    try {
      final (people, rest) = asked.isEmpty
          ? (await all(api, '/patients?sort=$order', 'results'), false)
          : await api
                .get('/patients?q=${Uri.encodeQueryComponent(asked)}&sort=$order')
                .then((r) => ((r['results'] as List? ?? const []).cast<Map<String, dynamic>>(), r['more'] == true));
      if (_gone || mine != _asked) return;
      found = people.map(RegisterEntry.new).toList();
      of = asked;
      more = rest;
      failure = null;
    } on ApiError catch (e) {
      if (_gone || mine != _asked) return;
      failure = sentence(unsentText(e));
    }
    busy = false;
    notifyListeners();
  }

  @override
  void dispose() {
    _gone = true;
    _wait?.cancel();
    super.dispose();
  }
}

/// Somebody on the register to press.
class PersonRow extends StatelessWidget {
  const PersonRow(this.person, {super.key, required this.onTap, this.inCard = true});
  final RegisterEntry person;
  final VoidCallback? onTap;

  /// Inside a card or a pop-up, so it stands on the ground's colour.
  final bool inCard;

  @override
  Widget build(BuildContext context) => CareRow(
    leading: CareFace(words: _initials(person), size: 46),
    title: person.name,
    detail: person.about,
    fill: inCard ? context.look.ground : null,
    onTap: onTap,
  );
}

String _initials(RegisterEntry p) => [
  for (final part in [p.given, p.family])
    if (part != null && part.isNotEmpty) part[0],
].join();

/// Whoever was chosen, and the way to choose another.
class PersonChosen extends StatelessWidget {
  const PersonChosen({
    super.key,
    required this.initials,
    required this.name,
    required this.about,
    this.change,
    this.onChange,
  });
  PersonChosen.patient(RegisterEntry p, {super.key, this.change = 'Choose another patient', this.onChange})
    : initials = _initials(p),
      name = p.name,
      about = p.about;
  final String initials;
  final String name;
  final String about;

  /// What "Change" does, for who hears the page.
  final String? change;
  final VoidCallback? onChange;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Container(
      padding: const EdgeInsets.fromLTRB(10, 10, 8, 10),
      decoration: BoxDecoration(
        color: look.ground,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: look.next, width: 1.5),
      ),
      child: Row(
        children: [
          CareFace(words: initials, size: 46),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name, style: Words.name(look.title)),
                if (about.isNotEmpty) ...[const SizedBox(height: 2), Text(about, style: Words.detail(look.detail))],
              ],
            ),
          ),
          if (onChange != null)
            CareLink(tr('Change'), semanticLabel: change == null ? null : tr(change!), onTap: onChange),
        ],
      ),
    );
  }
}

/// Finds one patient: the search, who matches, and the way to add somebody new.
class RegisterFinder extends StatefulWidget {
  const RegisterFinder({
    super.key,
    required this.api,
    required this.onPick,
    this.label = 'Name, mobile or patient number',
    this.not,
    this.most = 5,
    this.wrong,
    this.onNew,
    this.start,
    this.noMatch = 'Check the spelling, or search by mobile number.',
  });
  final Api api;
  final ValueChanged<RegisterEntry> onPick;
  final String label;

  /// Left out: whoever's own record this is.
  final String? not;

  /// Shown at most; more typing narrows them.
  final int most;
  final String? wrong;

  /// Given where somebody new can be added, with what was typed.
  final ValueChanged<String>? onNew;

  /// Said before anything is typed.
  final Widget? start;
  final String noMatch;

  @override
  State<RegisterFinder> createState() => _RegisterFinderState();
}

class _RegisterFinderState extends State<RegisterFinder> {
  late final search = RegisterSearch(widget.api);
  final words = TextEditingController();

  @override
  void dispose() {
    search.dispose();
    words.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: search,
    builder: (context, _) {
      final look = context.look;
      final found = search.found?.where((p) => p.id != widget.not).toList();
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CareField(
            label: tr(widget.label),
            controller: words,
            icon: 'search',
            wrong: found == null || found.isEmpty ? widget.wrong : null,
            onChanged: search.type,
          ),
          if (search.failure != null) ...[
            const SizedBox(height: 14),
            CareNotice(search.failure!, tone: CareTone.bad, action: tr('Try again'), onAction: search.again),
          ] else if (found == null) ...[
            if (widget.start != null) ...[const SizedBox(height: 14), widget.start!],
          ] else if (found.isEmpty) ...[
            const SizedBox(height: 14),
            CareEmpty(
              inCard: true,
              icon: 'search',
              title: tr('Nobody matches "{0}"', [search.of]),
              line: tr(widget.noMatch),
              action: widget.onNew == null ? null : tr('Add as a new patient'),
              onAction: () => widget.onNew!(words.text),
            ),
          ] else ...[
            for (final person in found.take(widget.most)) ...[
              const SizedBox(height: 10),
              PersonRow(person, onTap: () => widget.onPick(person)),
            ],
            if (search.more || found.length > widget.most) ...[
              const SizedBox(height: 12),
              Text(
                tr('More patients match. Type more of the name, or the mobile number.'),
                style: Words.detail(look.detail),
              ),
            ],
            if (widget.onNew != null) ...[
              const SizedBox(height: 12),
              CarePill(tr('Add as a new patient'), kind: PillKind.soft, onTap: () => widget.onNew!(words.text)),
            ],
          ],
        ],
      );
    },
  );
}
