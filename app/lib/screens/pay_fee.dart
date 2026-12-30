import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/words.dart';
import '../api/api.dart';
import '../patient/booking.dart';
import '../patient/data.dart' show Tone;
import '../patient/visit_record.dart';
import '../theme/look.dart';
import '../ui/care.dart';
import '../ui/care_field.dart';
import '../ui/care_page.dart';
import '../ui/loading.dart';

const _open = ['INITIATING', 'CREATED', 'PENDING', 'INITIATION_UNKNOWN'];
const _retry = ['FAILED', 'EXPIRED', 'INITIATION_REJECTED'];

/// How often a payment on its way is looked at again.
const _every = Duration(seconds: 5);

/// The least that mobile money takes.
const _least = 100;

/// The visit's fee, that it can be paid at the hospital as well, and where a
/// mobile money payment stands (web/src/components/SandboxPayment.tsx).
/// Nothing is shown where there is no fee, or where the hospital does not take
/// mobile money. The amount is the server's; nobody types it.
///
/// A payment made, or on its way, is shown whatever became of the visit: money
/// that left a patient's phone never disappears from its page. It is asked for
/// only while the visit is going ahead ([asks]).
class PayFee extends StatefulWidget {
  const PayFee({super.key, required this.api, required this.visitId, required this.asks, this.service});
  final Api api;
  final String visitId;
  final String? service;
  final bool asks;

  @override
  State<PayFee> createState() => _PayFeeState();
}

class _PayFeeState extends State<PayFee> {
  Map<String, dynamic>? payment;
  final number = TextEditingController();
  Timer? timer;
  bool busy = false;
  String? failure;

  String get path => '/appointments/${Uri.encodeComponent(widget.visitId)}/payment';
  String get status => payment?['status'] as String? ?? '';
  bool get paid => payment?['paid'] == true;
  bool get open => payment != null && !paid && _open.contains(status);

  @override
  void initState() {
    super.initState();
    unawaited(read());
  }

  @override
  void dispose() {
    timer?.cancel();
    number.dispose();
    super.dispose();
  }

  void _found(Map<String, dynamic> found) {
    if (!mounted) return;
    setState(() => payment = found);
    timer?.cancel();
    if (open) timer = Timer(_every, () => unawaited(read()));
  }

  Future<void> read() async {
    try {
      _found(await widget.api.get(path));
    } on ApiError {
      // Looked at again while one is on its way; otherwise nothing is said of it.
      if (mounted && open) timer = Timer(_every, () => unawaited(read()));
    }
  }

  Future<void> pay() async {
    if (busy || number.text.trim().isEmpty) return;
    setState(() {
      busy = true;
      failure = null;
    });
    try {
      _found(await widget.api.send('POST', path, {'attemptId': newUuid(), 'phone': number.text.trim()}));
    } on ApiError catch (e) {
      // A prompt can be sent even when its answer is lost.
      await read();
      if (mounted && !paid && !open) {
        unawaited(HapticFeedback.heavyImpact());
        setState(
          () => failure = switch (e.status) {
            400 => tr('Enter a Cameroon mobile number, for example 6 70 00 00 00.'),
            409 => tr('This visit cannot be paid here right now. You can pay at the hospital.'),
            _ => tr('We could not start the payment. Try again, or pay at the hospital.'),
          },
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final amount = payment?['amount'] as num?;
    if (amount == null || amount <= 0) return const SizedBox.shrink();
    if (!paid && !open && (!widget.asks || amount < _least)) return const SizedBox.shrink();
    final look = context.look;
    final owed = moneyWords(amount, payment!['currency'] as String?)!;
    final failed = !paid && !open && _retry.contains(status);
    final (standing, tone) = paid
        ? (tr('Paid'), Tone.confirmed)
        : open
        ? (tr('Waiting'), Tone.awaiting)
        : failed
        ? (tr('Did not go through'), Tone.cancelled)
        : (tr('Not paid'), Tone.neutral);
    final phone = payment!['payerPhone'] as String?;
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: CareCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              spacing: 12,
              runSpacing: 8,
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Semantics(header: true, child: Text(tr('Visit fee'), style: Words.name(look.title))),
                CareChip(standing, tone: tone),
              ],
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(child: Text(widget.service ?? tr('This visit'), style: Words.body(look.detail))),
                const SizedBox(width: 12),
                Text(owed, style: Words.heading(look.title)),
              ],
            ),
            const SizedBox(height: 12),
            if (paid)
              CareSaid(
                'checkMark',
                payment!['method'] == 'CASH'
                    ? tr('Fee paid in cash at the hospital, {0}.', [owed])
                    : tr('Fee paid, {0}.', [owed]),
                ink: look.title,
                mark: look.goodMark,
              )
            else if (open)
              Semantics(
                liveRegion: true,
                child: Row(
                  children: [
                    LoadingIndicator(size: 28, color: look.next, label: tr('Waiting for the payment')),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Text(
                        [
                          if (const ['PENDING', 'CREATED'].contains(status)) ...[
                            tr('Approve the payment on your phone.'),
                            if (phone != null) tr('We sent a prompt to {0}.', [phone]),
                          ] else
                            tr('We are checking whether the payment prompt was sent.'),
                          tr('This updates here by itself.'),
                        ].join(' '),
                        style: Words.body(look.title),
                      ),
                    ),
                  ],
                ),
              )
            else ...[
              if (failed)
                CareNotice(
                  tr('The payment did not go through. You can try again, or pay at the hospital.'),
                  tone: CareTone.bad,
                )
              else
                Text(
                  tr('You can pay at the hospital on the day, or now with mobile money.'),
                  style: Words.body(look.title),
                ),
              const SizedBox(height: 16),
              CareField(
                label: tr('Mobile money number'),
                icon: 'phone',
                controller: number,
                keyboard: TextInputType.phone,
                autofill: const [AutofillHints.telephoneNumberNational],
                action: TextInputAction.done,
                enabled: !busy,
                wrong: failure,
                help: tr('For example 6 70 00 00 00.'),
                onChanged: (_) => setState(() => failure = null),
              ),
              const SizedBox(height: 14),
              CarePill(
                busy ? tr('Sending payment prompt') : tr('Pay {0} with mobile money', [owed]),
                kind: PillKind.soft,
                busy: busy,
                onTap: busy || number.text.trim().isEmpty ? null : () => unawaited(pay()),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
