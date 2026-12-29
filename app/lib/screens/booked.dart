import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../api/api.dart' show Me;
import '../patient/calendar.dart';
import '../patient/data.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_page.dart';
import '../ui/icons.dart';
import '../ui/layout.dart';
import '../ui/widgets.dart' show Rise;

/// The moment a booking succeeds (FR-BKG-08): the time, who it is with, the
/// reference, and what happens next (web/src/patient/Booked.tsx).
///
/// What happens next is what Atria actually does: the confirmation email goes
/// now if there is an address, and the text reminder at the hospital's own
/// lead time, or a confirmation text straight away when the visit is sooner
/// than that (FR-REM-06).
class BookedScreen extends StatelessWidget {
  const BookedScreen({super.key, required this.id, required this.store, required this.me});
  final String id;
  final PatientStore store;
  final Me? me;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: store,
    builder: (context, _) {
      final tablet = context.isTablet;
      final side = tablet ? 28.0 : 16.0;
      Widget page(List<Widget> children) => Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 760),
          child: ListView(
            shrinkWrap: tablet,
            padding: EdgeInsets.fromLTRB(side, 16, side, tablet ? 40 : 120),
            children: children,
          ),
        ),
      );
      final state = store.state;
      if (state is DataLoading) return const Center(child: CareLoading('Loading your visit'));
      final data = state is DataReady ? state.data : null;
      final visit = data?.appointments.where((a) => a.id == id).firstOrNull;
      if (data == null || visit == null) {
        return page([
          CareEmpty(
            icon: 'calendar',
            title: 'This visit could not be shown',
            line: 'My visits has everything you have booked.',
            action: 'Go to My visits',
            onAction: () => context.go('/visits'),
          ),
        ]);
      }
      final clinician = data.clinicianOf(visit);
      final where = [
        clinician?.specialty,
        data.clinicOf(visit)?.name,
        data.typeOf(visit)?.name,
      ].nonNulls.where((s) => s.isNotEmpty).join(' · ');
      final reminder = reminderAt(visit, data.reminderLeadHours);
      final next = [
        if (me?.email?.isNotEmpty ?? false)
          ('mail', 'Confirmation by email', 'Sent now, with your reference')
        else
          ('info', 'Keep your reference', visit.reference),
        if (me?.phoneE164?.isNotEmpty ?? false)
          reminder == null
              ? ('phone', 'Confirmation by text', 'Sent now, as the visit is soon')
              : ('phone', 'Text reminder', '${ClinicClock.day(reminder)}, ${ClinicClock.time(reminder)}'),
        ('clock', 'Arrive 10 minutes early', 'Bring your ID and any referral letter.'),
      ];
      return page([
        Rise(
          child: CareStatement(
            eyebrow: 'You are booked',
            title: '${ClinicClock.near(visit.startAt)}, ${ClinicClock.time(visit.startAt)}',
            face: CareFace(
              icon: 'checkMark',
              size: tablet ? 96 : 60,
              fill: onStatement.withValues(alpha: .16),
              ink: onStatement,
            ),
            facts: [
              Text(clinicianName(clinician), style: Words.name(onStatement)),
              const SizedBox(height: 4),
              if (where.isNotEmpty) Text(where, style: Words.detail(quietOnStatement)),
              Text('Reference ${visit.reference}', style: Words.detail(quietOnStatement)),
            ],
          ),
        ),
        const SizedBox(height: 14),
        Rise(
          index: 1,
          child: CarePills(
            pills: [
              CarePill('View my visit', onTap: () => context.go('/visits/${visit.id}')),
              CarePill(
                'Add to calendar',
                icon: 'calendar',
                kind: PillKind.soft,
                onTap: () => unawaited(addToCalendar(context, visit, data)),
              ),
            ],
          ),
        ),
        const SizedBox(height: 22),
        const CarePart('What happens next'),
        const SizedBox(height: 10),
        for (final (i, (icon, title, line)) in next.indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          Rise(index: i + 2, child: _Next(icon, title, line)),
        ],
      ]);
    },
  );
}

/// One thing that happens next, on a card of its own.
class _Next extends StatelessWidget {
  const _Next(this.icon, this.title, this.line);
  final String icon;
  final String title;
  final String line;

  @override
  Widget build(BuildContext context) {
    final look = context.look;
    return CareCard(
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          Container(
            width: 46,
            height: 46,
            alignment: Alignment.center,
            decoration: BoxDecoration(color: look.soft, shape: BoxShape.circle),
            child: AtriaIcon(icon, size: 21, color: look.nextInk),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: Words.body(look.title, weight: 600)),
                Text(line, style: Words.detail(look.detail)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
