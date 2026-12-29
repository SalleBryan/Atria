import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/api.dart';
import '../patient/data.dart';
import '../patient/queue_today.dart';
import '../ui/sheets.dart';
import '../theme/theme.dart';
import '../theme/tokens.dart';
import '../ui/expressive.dart';
import '../ui/form_parts.dart';
import '../ui/glass.dart';
import '../ui/icons.dart';
import '../ui/loading.dart';
import '../ui/widgets.dart';

const _weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _monthNames = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

// -------------------------------------------------------------- your place

/// "Mobile · Queue ticket" (Figma 310:2): the place, the window to arrive
/// in, and giving the place up, which cancels the ticket (2026-09-28).
class QueueTicketScreen extends StatefulWidget {
  const QueueTicketScreen({super.key, required this.id, required this.store});
  final String id;
  final PatientStore store;

  @override
  State<QueueTicketScreen> createState() => _QueueTicketScreenState();
}

class _QueueTicketScreenState extends State<QueueTicketScreen> {
  QueueSession? session;
  bool busy = false;
  String? failure;

  Appointment? get ticket => switch (widget.store.state) {
    DataReady(:final data) => data.appointments.where((a) => a.id == widget.id).firstOrNull,
    _ => null,
  };

  @override
  void initState() {
    super.initState();
    _session();
  }

  Future<void> _session() async {
    final id = ticket?.sessionId;
    if (id == null) return;
    try {
      final found = await widget.store.api.get('/sessions/$id');
      if (mounted) setState(() => session = QueueSession(found));
    } on ApiError {
      // The ticket stands without the session's figures.
    }
  }

  /// Giving the place up cannot be undone once the session fills, so it is
  /// asked first.
  void confirmGiveUp() => showGlassSheet(
    context,
    title: 'Give up your place?',
    children: [
      Text(
        'Your place goes to the next person waiting. If you change your mind you can join again while places are left, '
        'but you join at the back.',
        style: AtriaType.body(size: 13.5, color: AtriaColors.ink700),
      ),
      const SizedBox(height: 20),
      Builder(
        builder: (sheet) => Row(
          children: [
            Expanded(
              child: SecondaryButton(label: 'Keep my place', onPressed: () => Navigator.of(sheet).pop()),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: PrimaryButton(
                label: 'Give it up',
                danger: true,
                onPressed: () {
                  Navigator.of(sheet).pop();
                  giveUp();
                },
              ),
            ),
          ],
        ),
      ),
    ],
  );

  Future<void> giveUp() async {
    final t = ticket;
    if (t == null) return;
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      await widget.store.api.send('DELETE', '/appointments/${t.id}', {'reason': 'Gave up the place'});
      await widget.store.reload();
      if (mounted) {
        say(context, 'You gave up your place');
        context.go('/visits');
      }
    } on ApiError catch (e) {
      if (mounted) setState(() => failure = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  String _clock(DateTime t) {
    final local = t.toUtc().add(const Duration(hours: 1)); // hospital time, UTC+1
    return '${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.store,
    builder: (context, _) {
      final t = ticket;
      final data = widget.store.state is DataReady ? (widget.store.state as DataReady).data : null;
      final clinic = data?.clinics.where((c) => c.id == t?.clinicId).firstOrNull;
      if (t == null) {
        return const Scaffold(
          body: PageBackground(child: LoadingPane(label: 'Loading your place')),
        );
      }
      final open = !t.state.contains('CANCELLED') && t.state != 'COMPLETED';
      final window = '${_clock(t.startAt)} to ${_clock(t.endAt)}';
      final d = t.startAt.toUtc().add(const Duration(hours: 1));
      // The expected turn is ten minutes after the window opens.
      final wait = open
          ? math.max(0, t.startAt.add(const Duration(minutes: 10)).difference(DateTime.now()).inMinutes)
          : null;
      return Scaffold(
        body: PageBackground(
          child: SafeArea(
            child: Column(
              children: [
                Expanded(
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(20, 14, 20, 20),
                    children: [
                      const Rise(child: _Bar(title: 'Your place')),
                      const SizedBox(height: 16),
                      Rise(
                        index: 1,
                        child: _QueueHero(
                          initialsOf: clinic?.name ?? 'Outpatients',
                          title: clinic?.name ?? 'Outpatients',
                          sub:
                              '${session?.part ?? 'Session'} · ${_weekdays[d.weekday - 1]} ${d.day} ${_monthNames[d.month - 1].substring(0, 3)}',
                          chip: open ? 'Arrive inside your window' : 'This place was given up',
                          // As the web's ticket has it: the place is a detail, the
                          // arrival window is what the patient acts on.
                          stats: [
                            (
                              session == null ? '${t.position ?? '–'}' : '${t.position ?? '–'} of ${session!.issued}',
                              'Place',
                            ),
                            (_clock(t.startAt), 'Arrive from'),
                            (wait == null ? '–' : shortWait(wait), 'Est. wait'),
                            ('${session?.clinicians ?? '–'}', 'Clinicians'),
                          ],
                        ),
                      ),
                      const SizedBox(height: 20),
                      Row(
                        children: [
                          Expanded(
                            child: Text('Your ticket', style: AtriaType.display(size: 17, weight: FontWeight.w600)),
                          ),
                          if (open)
                            Text(
                              'Live',
                              style: AtriaType.body(size: 12.5, weight: FontWeight.w600, color: AtriaColors.blue600),
                            ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      Rise(
                        index: 2,
                        child: Glass(
                          radius: 26,
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      'Arrive between',
                                      style: AtriaType.body(
                                        size: 12.5,
                                        weight: FontWeight.w600,
                                        color: AtriaColors.inkSoft,
                                      ),
                                    ),
                                  ),
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                                    decoration: BoxDecoration(
                                      borderRadius: BorderRadius.circular(999),
                                      border: Border.all(
                                        color: open ? AtriaColors.blue600 : AtriaColors.cancelled,
                                        width: 1.5,
                                      ),
                                    ),
                                    child: Text(
                                      open ? 'Booked' : 'Given up',
                                      style: AtriaType.body(
                                        size: 12,
                                        weight: FontWeight.w600,
                                        color: open ? AtriaColors.blue700 : AtriaColors.cancelledInk,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 8),
                              Text(window, style: AtriaType.display(size: 30, color: AtriaColors.blue700)),
                              const SizedBox(height: 6),
                              Text(
                                'Place ${t.position ?? '–'}${session == null ? '' : ' of ${session!.issued}'} · '
                                'come to the ${clinic?.name ?? 'outpatient'} desk; a doctor is assigned when you check in.',
                                style: AtriaType.body(size: 13.5, color: AtriaColors.ink700),
                              ),
                              const SizedBox(height: 8),
                              Text(
                                'We will message you if the window moves.',
                                style: AtriaType.body(size: 12.5, color: AtriaColors.inkSoft),
                              ),
                            ],
                          ),
                        ),
                      ),
                      if (failure != null) ...[const SizedBox(height: 14), Notice(failure!, tone: NoticeTone.error)],
                      if (open) ...[
                        const SizedBox(height: 16),
                        Rise(
                          index: 3,
                          child: PressableSurface(
                            color: Colors.white,
                            border: Border.all(color: AtriaColors.cancelled, width: 1.5),
                            radius: 18,
                            height: 52,
                            ink: AtriaColors.cancelled,
                            onTap: busy ? null : confirmGiveUp,
                            child: busy
                                ? const LoadingIndicator(
                                    size: 24,
                                    color: AtriaColors.cancelled,
                                    label: 'Giving up the place',
                                  )
                                : Text(
                                    'Give up my place',
                                    style: AtriaType.body(
                                      size: 13.5,
                                      weight: FontWeight.w600,
                                      color: AtriaColors.cancelledInk,
                                    ),
                                  ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                _Dock(
                  label: 'Arrive $window',
                  title: 'We text you if it moves',
                  action: 'Directions',
                  onTap: clinic == null
                      ? null
                      : () => launchUrl(clinic.directions, mode: LaunchMode.externalApplication),
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
}

// -------------------------------------------------------------- shared

class _Bar extends StatelessWidget {
  const _Bar({required this.title});
  final String title;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      BackSquare(onPressed: () => context.canPop() ? context.pop() : context.go('/home')),
      Expanded(
        child: Text(
          title,
          textAlign: TextAlign.center,
          style: AtriaType.display(size: 16, weight: FontWeight.w600),
        ),
      ),
      const SizedBox(width: 42),
    ],
  );
}

class _QueueHero extends StatelessWidget {
  const _QueueHero({
    required this.initialsOf,
    required this.title,
    required this.sub,
    required this.chip,
    required this.stats,
  });
  final String initialsOf;
  final String title;
  final String sub;
  final String chip;
  final List<(String, String)> stats;

  @override
  Widget build(BuildContext context) {
    final words = initialsOf.split(' ').where((w) => w.isNotEmpty && w[0] == w[0].toUpperCase()).toList();
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(30),
        gradient: cssGradient(
          155,
          const [AtriaColors.blue500, AtriaColors.blue600, Color(0xFF1E52C4)],
          [.144, .486, .856],
        ),
        boxShadow: const [BoxShadow(offset: Offset(0, 14), blurRadius: 32, color: Color(0x521E52C4))],
      ),
      child: Column(
        children: [
          Row(
            children: [
              Container(
                width: 70,
                height: 70,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(24),
                  gradient: cssGradient(150, const [Color(0xF2FFFFFF), Color(0xBDFFFFFF)], [.134, .866]),
                ),
                child: Text(
                  words.take(2).map((w) => w[0]).join(),
                  style: AtriaType.display(size: 22, color: const Color(0xFF1E52C4)),
                ),
              ),
              const SizedBox(width: 15),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: AtriaType.display(size: 19, weight: FontWeight.w600, color: Colors.white),
                    ),
                    const SizedBox(height: 3),
                    Text(sub, style: AtriaType.body(size: 12.5, color: Colors.white)),
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(999),
                        color: Colors.white.withValues(alpha: .16),
                        border: Border.all(color: Colors.white.withValues(alpha: .6)),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const AtriaIcon('clock', size: 12, color: Colors.white),
                          const SizedBox(width: 6),
                          Flexible(
                            child: Text(
                              chip,
                              style: AtriaType.body(size: 11.5, weight: FontWeight.w600, color: Colors.white),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          Container(
            decoration: glassOnAccent(20),
            child: Row(
              children: [
                for (final (value, label) in stats)
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      child: Column(
                        children: [
                          Pop(
                            value: value,
                            child: Text(
                              value,
                              style: AtriaType.display(size: 17, color: Colors.white).copyWith(height: 1.25),
                            ),
                          ),
                          Text(
                            label,
                            style: AtriaType.body(size: 10, weight: FontWeight.w600, color: Colors.white),
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// The dock at the foot (308:2): what is chosen, and the one action.
class _Dock extends StatelessWidget {
  const _Dock({required this.label, required this.title, required this.action, required this.onTap});
  final String label;
  final String title;
  final String action;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
    child: Glass(
      radius: 26,
      padding: const EdgeInsets.fromLTRB(16, 12, 12, 12),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AtriaType.body(size: 11.5, color: AtriaColors.inkSoft),
                ),
                Text(
                  title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: AtriaType.body(size: 14, weight: FontWeight.w700, color: AtriaColors.inkPrimary, height: 1.3),
                ),
              ],
            ),
          ),
          const SizedBox(width: 10),
          SizedBox(
            width: 136,
            child: PressableSurface(
              gradient: onTap == null ? AtriaGradients.disabled : accentGradient(160),
              shadow: onTap == null
                  ? null
                  : const BoxShadow(offset: Offset(0, 8), blurRadius: 18, color: Color(0x4D2F6BE4)),
              radius: 18,
              height: 52,
              ink: Colors.white,
              semanticLabel: action,
              onTap: onTap,
              child: Text(
                action,
                style: AtriaType.body(size: 14, weight: FontWeight.w600, color: Colors.white),
              ),
            ),
          ),
        ],
      ),
    ),
  );
}
