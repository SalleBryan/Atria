import 'package:flutter/material.dart';

import 'data.dart';
import 'day.dart';
import 'doctor_day.dart';
import 'front_desk.dart';
import 'payment_rules.dart';
import 'payments.dart' show openPayments;
import 'unit_board.dart';

/// The day, as the person signed in needs it.
class StaffDayScreen extends StatefulWidget {
  const StaffDayScreen({super.key, required this.store, this.date, this.clinician});
  final StaffStore store;
  final String? date;
  final String? clinician;

  @override
  State<StaffDayScreen> createState() => _StaffDayScreenState();
}

class _StaffDayScreenState extends State<StaffDayScreen> {
  late final day = StaffDay(widget.store, date: widget.date, clinician: widget.clinician);
  late final reads = UnitReads(widget.store);

  /// What the front desk has left to settle besides arrivals.
  LiveRead<List<OpenPayment>>? payments;

  @override
  void initState() {
    super.initState();
    day.addListener(_follow);
    if (widget.store.role == StaffRole.receptionist) {
      payments = openPayments(widget.store)..addListener(() => setState(() {}));
    }
    _follow();
  }

  /// The doctors and the messages are the shown day's and unit's too.
  void _follow() {
    if (widget.store.role == StaffRole.manager) reads.turnTo(widget.store.clinicId, day.date);
  }

  @override
  void dispose() {
    day.dispose();
    reads.dispose();
    payments?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([day, reads]),
    builder: (context, _) => switch (widget.store.role) {
      StaffRole.clinician => DoctorDay(day: day),
      StaffRole.manager => UnitBoard(day: day, reads: reads),
      // An administrator works in the web's console alone (ADR 0021).
      StaffRole.receptionist || StaffRole.admin => FrontDesk(day: day, payments: payments?.value?.length ?? 0),
    },
  );
}
