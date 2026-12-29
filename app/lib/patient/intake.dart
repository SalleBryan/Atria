import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/api.dart';
import '../theme/look.dart';
import '../theme/tokens.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/expressive.dart' show say;
import '../ui/icons.dart';
import 'data.dart';

/// Care context (FR-BKG-15, FR-PRV-10): the few questions a visit type asks
/// ahead of the visit, as the web's IntakeFields and IntakeDialog put them.
/// Only the patient and the assigned clinician read the answers.
class IntakeField {
  IntakeField(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['id'] as String;
  String get kind => raw['kind'] as String? ?? 'text';
  String get label => raw['label'] as String? ?? '';
  String? get hint => raw['hint'] as String?;
  bool get required => raw['required'] == true;
  int? get max => raw['max'] as int?;
  int? get min => raw['min'] as int?;
  List<(String, String)> get options => [
    for (final o in (raw['options'] as List? ?? const []).cast<Map>()) ('${o['id']}', '${o['label']}'),
  ];
}

class IntakeForm {
  IntakeForm(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['intakeFormId'] as String? ?? '';
  String get name => raw['name'] as String? ?? '';
  List<IntakeField> get fields => [
    for (final f in (raw['fields'] as List? ?? const []).cast<Map<String, dynamic>>()) IntakeField(f),
  ];

  static IntakeForm? of(Object? raw) => raw is Map<String, dynamic> ? IntakeForm(raw) : null;
}

/// The needed questions left unanswered.
List<IntakeField> missingAnswers(IntakeForm form, Map<String, Object?> answers) =>
    form.fields.where((f) => f.required && (answers[f.id] == null || answers[f.id] == '')).toList();

/// "Before your visit" (web/src/components/IntakeDialog.tsx), a pop-up.
///
/// At booking it is the step between choosing a time and holding it: the
/// patient answers what they like, agrees to share, and books; or books
/// without answering, and can add answers from the visit later. With no [at]
/// it adds or changes the answers of a visit, until it starts.
///
/// [onSend] sends the answers, or nothing when the patient skips them. It
/// gives back why that did not go through, and the pop-up stays open with
/// everything in it; or null, and it closes.
Future<void> showIntake(
  BuildContext context, {
  required IntakeForm form,
  required String clinician,
  required Future<String?> Function(Map<String, Object?>? answers) onSend,
  Map<String, Object?>? initial,
  DateTime? at,
}) => showCareSheet<void>(
  context,
  builder: (_) => _IntakeSheet(form: form, clinician: clinician, onSend: onSend, initial: initial, at: at),
);

class _IntakeSheet extends StatefulWidget {
  const _IntakeSheet({
    required this.form,
    required this.clinician,
    required this.onSend,
    required this.initial,
    required this.at,
  });
  final IntakeForm form;
  final String clinician;
  final Future<String?> Function(Map<String, Object?>? answers) onSend;
  final Map<String, Object?>? initial;
  final DateTime? at;

  @override
  State<_IntakeSheet> createState() => _IntakeSheetState();
}

class _IntakeSheetState extends State<_IntakeSheet> {
  late final answers = <String, Object?>{...?widget.initial};
  late bool consent = widget.initial != null;

  /// Which button is at work: the answers, or booking without them.
  bool sharing = false;
  bool skipping = false;

  /// What is missing is said once somebody has tried to send it.
  bool tried = false;
  String? failure;
  final places = <String, GlobalKey>{};

  bool get busy => sharing || skipping;

  Future<void> _send(Map<String, Object?>? given) async {
    setState(() => failure = null);
    final why = await widget.onSend(given);
    if (!mounted) return;
    if (why == null) return Navigator.of(context).pop();
    setState(() {
      failure = why;
      sharing = skipping = false;
    });
    _show('failure');
  }

  void share() {
    final missing = missingAnswers(widget.form, answers);
    if (missing.isNotEmpty || !consent) {
      setState(() => tried = true);
      unawaited(HapticFeedback.heavyImpact());
      _show(missing.firstOrNull?.id ?? 'consent');
      return;
    }
    setState(() => sharing = true);
    unawaited(_send({...answers}..removeWhere((_, v) => v == null || v == '')));
  }

  void skip() {
    setState(() => skipping = true);
    unawaited(_send(null));
  }

  /// Brings what needs a look into view.
  void _show(String id) => WidgetsBinding.instance.addPostFrameCallback((_) {
    final at = places[id]?.currentContext;
    if (at != null && at.mounted) {
      unawaited(Scrollable.ensureVisible(at, alignment: .3, duration: AtriaMotion.spatialDefaultDuration));
    }
  });

  Key _place(String id) => places.putIfAbsent(id, GlobalKey.new);

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final booking = widget.at != null;
    final missing = tried ? {for (final f in missingAnswers(widget.form, answers)) f.id} : const <String>{};
    return CareSheet(
      icon: 'clipboard',
      title: 'Before your visit',
      line: booking
          ? 'A few questions from ${widget.clinician}. Answer what you like, or book now and add them later from '
                'your visit.'
          : 'A few questions from ${widget.clinician}. You can change your answers until the visit starts.',
      held: busy,
      pills: [
        if (booking)
          CarePill(
            skipping ? 'Booking' : 'Book without answers',
            kind: PillKind.soft,
            busy: skipping,
            onTap: busy ? null : skip,
          )
        else
          CarePill('Not now', kind: PillKind.soft, onTap: busy ? null : () => Navigator.of(context).pop()),
        CarePill(
          sharing ? (booking ? 'Booking' : 'Saving') : (booking ? 'Share and book' : 'Save answers'),
          busy: sharing,
          onTap: busy ? null : share,
        ),
      ],
      children: [
        if (widget.at case final DateTime at) ...[
          CareCard(
            color: look.ground,
            lifted: false,
            radius: 24,
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                CareDate(month: ClinicClock.month(at), date: ClinicClock.date(at)),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(widget.clinician, style: Words.name(look.title)),
                      Text('${ClinicClock.day(at)}, ${ClinicClock.time(at)}', style: Words.detail(look.detail)),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 22),
        ],
        for (final field in widget.form.fields) ...[
          _Question(
            key: _place(field.id),
            field: field,
            value: answers[field.id],
            wrong: missing.contains(field.id),
            onChanged: (value) => setState(() {
              answers[field.id] = value;
              failure = null;
            }),
          ),
          const SizedBox(height: 22),
        ],
        _Consent(
          key: _place('consent'),
          clinician: widget.clinician,
          on: consent,
          wrong: tried && !consent,
          onChanged: (on) => setState(() {
            consent = on;
            failure = null;
          }),
        ),
        if (failure != null) ...[
          const SizedBox(height: 14),
          CareNotice(key: _place('failure'), failure!, tone: CareTone.bad),
        ],
      ],
    );
  }
}

/// A question is often a whole sentence, so it stands above its answer rather
/// than floating into a field's outline.
class _Question extends StatefulWidget {
  const _Question({super.key, required this.field, required this.value, required this.wrong, required this.onChanged});
  final IntakeField field;
  final Object? value;
  final bool wrong;
  final ValueChanged<Object?> onChanged;

  @override
  State<_Question> createState() => _QuestionState();
}

class _QuestionState extends State<_Question> {
  late final text = TextEditingController(text: widget.value == null ? '' : '${widget.value}');

  @override
  void dispose() {
    text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final f = widget.field;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text.rich(
          TextSpan(
            text: f.label,
            style: Words.body(look.title, weight: 700),
            children: [TextSpan(text: f.required ? '  Needed' : '  Optional', style: Words.detail(look.detail))],
          ),
        ),
        if (f.hint != null) ...[const SizedBox(height: 2), Text(f.hint!, style: Words.detail(look.detail))],
        const SizedBox(height: 9),
        if (f.kind == 'choice' || f.kind == 'yesNo') _choices(f) else _field(f, look),
        if (widget.wrong) ...[
          const SizedBox(height: 7),
          Semantics(
            liveRegion: true,
            child: Text('Please answer: ${f.label}', style: Words.detail(look.bad, weight: 600)),
          ),
        ],
      ],
    );
  }

  Widget _choices(IntakeField f) => Wrap(
    spacing: 8,
    runSpacing: 8,
    children: [
      for (final (value, label) in f.kind == 'yesNo' ? const [(true, 'Yes'), (false, 'No')] : f.options)
        CareChoice(
          label,
          on: widget.value == value,
          onTap: () => widget.onChanged(widget.value == value ? null : value),
        ),
    ],
  );

  Widget _field(IntakeField f, Look look) {
    final long = f.kind == 'longText';
    final number = f.kind == 'number';
    OutlineInputBorder edge(Color color, double width) => OutlineInputBorder(
      borderRadius: BorderRadius.circular(18),
      borderSide: BorderSide(color: color, width: width),
    );
    final field = Semantics(
      label: f.label,
      child: TextField(
        controller: text,
        minLines: long ? 3 : 1,
        maxLines: long ? 6 : 1,
        maxLength: number ? 4 : (f.max ?? (long ? 1000 : 160)),
        keyboardType: number ? TextInputType.number : (long ? TextInputType.multiline : TextInputType.text),
        textCapitalization: TextCapitalization.sentences,
        inputFormatters: number ? [FilteringTextInputFormatter.digitsOnly] : null,
        onTapOutside: (_) => FocusManager.instance.primaryFocus?.unfocus(),
        onChanged: (v) => widget.onChanged(number ? int.tryParse(v) : (v.trim().isEmpty ? null : v)),
        style: Words.body(look.title).copyWith(fontSize: 16),
        decoration: InputDecoration(
          filled: true,
          fillColor: look.card,
          counterText: '',
          contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
          enabledBorder: edge(widget.wrong ? look.badMark : look.edge, 1.5),
          focusedBorder: edge(widget.wrong ? look.badMark : look.nextInk, 2.5),
        ),
      ),
    );
    if (!number) return field;
    return Row(
      children: [
        SizedBox(width: 140, child: field),
        if (f.min != null && f.max != null) ...[
          const SizedBox(width: 14),
          Expanded(child: Text('${f.min} to ${f.max}', style: Words.detail(look.detail))),
        ],
      ],
    );
  }
}

/// Needed to send anything at all, and it says exactly who reads the answers (AD-06).
class _Consent extends StatelessWidget {
  const _Consent({super.key, required this.clinician, required this.on, required this.wrong, required this.onChanged});
  final String clinician;
  final bool on;
  final bool wrong;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          checked: on,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () {
              unawaited(HapticFeedback.selectionClick());
              onChanged(!on);
            },
            child: AnimatedContainer(
              duration: AtriaMotion.effectsDefaultDuration,
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: look.ground,
                borderRadius: BorderRadius.circular(24),
                border: Border.all(color: wrong ? look.badMark : look.ground, width: 1.5),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  AnimatedContainer(
                    duration: AtriaMotion.spatialFastDuration,
                    curve: AtriaMotion.spatialFast,
                    width: 24,
                    height: 24,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: on ? look.next : look.card,
                      borderRadius: BorderRadius.circular(on ? 12 : 8),
                      border: Border.all(color: on ? look.next : look.edge, width: 1.5),
                    ),
                    child: on ? AtriaIcon('checkMark', size: 14, color: look.onNext) : null,
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Share my answers with $clinician', style: Words.body(look.title, weight: 700)),
                        const SizedBox(height: 2),
                        Text(
                          "The desk and the hospital's administrators cannot read them. They are deleted 90 days "
                          'after the visit.',
                          style: Words.detail(look.detail),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
        if (wrong) ...[
          const SizedBox(height: 7),
          Semantics(
            liveRegion: true,
            child: Text('Tick the box to share your answers.', style: Words.detail(look.bad, weight: 600)),
          ),
        ],
      ],
    );
  }
}

/// "Before your visit" on the visit page (web/src/patient/BeforeVisit.tsx):
/// the answers given and, while the visit is ahead, a way to add or change
/// them (GET and PUT /appointments/{id}/care-context).
class BeforeVisitCard extends StatefulWidget {
  const BeforeVisitCard({super.key, required this.api, required this.appointmentId, required this.clinician});
  final Api api;
  final String appointmentId;
  final String clinician;

  @override
  State<BeforeVisitCard> createState() => _BeforeVisitCardState();
}

class _BeforeVisitCardState extends State<BeforeVisitCard> {
  Map<String, dynamic>? held;
  bool failed = false;

  String get path => '/appointments/${Uri.encodeComponent(widget.appointmentId)}/care-context';

  @override
  void initState() {
    super.initState();
    unawaited(read());
  }

  Future<void> read() async {
    if (failed) setState(() => failed = false);
    try {
      final found = await widget.api.get(path);
      if (mounted) setState(() => held = found);
    } on ApiError {
      if (mounted) setState(() => failed = true);
    }
  }

  Future<void> edit(IntakeForm form, Map<String, Object?>? answers) => showIntake(
    context,
    form: form,
    clinician: widget.clinician,
    initial: answers,
    onSend: (given) async {
      try {
        final saved = await widget.api.send('PUT', path, {'answers': given, 'consent': true});
        if (mounted) {
          setState(() => held = saved);
          say(context, 'Your answers are saved.');
        }
        return null;
      } on ApiError catch (e) {
        return e.message;
      }
    },
  );

  static String shown(IntakeField f, Object? v) => switch (v) {
    true => 'Yes',
    false => 'No',
    _ => f.kind == 'choice' ? f.options.where((o) => o.$1 == '$v').firstOrNull?.$2 ?? '$v' : '$v',
  };

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    final data = held;
    final form = IntakeForm.of(data?['form']);
    final answers = (data?['answers'] as Map?)?.cast<String, Object?>();
    final answered = answers?.isNotEmpty ?? false;
    final editable = data?['editable'] == true;
    // Over and never answered: there is nothing left to say about it.
    if (data != null && (form == null || (!answered && !editable))) return const SizedBox.shrink();
    return CareCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(header: true, child: Text('Before your visit', style: Words.name(look.title))),
          const SizedBox(height: 10),
          if (failed)
            CareNotice(
              'The questions could not be read. Check your connection.',
              tone: CareTone.bad,
              action: 'Try again',
              onAction: () => unawaited(read()),
            )
          else if (data == null || form == null)
            const CareLoading('Loading the questions', height: 90)
          else ...[
            if (answered)
              for (final f in form.fields.where((f) => answers![f.id] != null)) ...[
                Text(f.label, style: Words.detail(look.detail)),
                const SizedBox(height: 2),
                Text(shown(f, answers![f.id]), style: Words.body(look.title, weight: 600)),
                const SizedBox(height: 14),
              ]
            else ...[
              Text(
                '${widget.clinician} asks a few questions ahead of the visit, so it starts where it should.',
                style: Words.body(look.title),
              ),
              const SizedBox(height: 14),
            ],
            if (editable) ...[
              CarePill(
                answered ? 'Change my answers' : 'Answer now',
                kind: PillKind.soft,
                onTap: () => unawaited(edit(form, answers)),
              ),
              const SizedBox(height: 14),
            ],
            Row(
              children: [
                AtriaIcon('lock', size: 15, color: look.detail),
                const SizedBox(width: 8),
                Expanded(child: Text('Only you and ${widget.clinician} read these.', style: Words.detail(look.detail))),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
