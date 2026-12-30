import 'dart:async';

import 'package:flutter/widgets.dart';

import '../api/api.dart';

/// How often a waiting patient's place is read again.
const ticketEvery = Duration(seconds: 30);

/// A place in the queue as it stands now (GET /appointments/{id}/ticket):
/// patients ahead, and when this one is likely to be seen.
///
/// Read again every 30 seconds while the app is in front, and at once when it
/// comes back. When a read fails the last answer stays, with the time it was
/// true, so the screen can say it may be out of date instead of nothing.
///
/// Only the first read, and the first after the app is looked at again, says
/// that a person opened the ticket. The rest are the page asking by itself, and
/// must not call off the text that follows an unread notification (ADR 0024).
class LiveTicket extends ChangeNotifier {
  LiveTicket(this.api, this.id) {
    _seen = AppLifecycleListener(
      onResume: () {
        _looked = true;
        _again();
      },
      onHide: () => _timer?.cancel(),
    );
    _again();
  }
  final Api api;
  final String id;
  late final AppLifecycleListener _seen;
  Timer? _timer;
  bool _looked = true;
  bool _gone = false;

  Map<String, dynamic>? found;
  DateTime? asOf;

  /// The last read did not work, so what is shown may have changed.
  bool stale = false;

  int get ahead => (found?['ahead'] as num?)?.toInt() ?? 0;
  bool get next => found?['next'] == true;
  bool get closed => found?['sessionStatus'] == 'CLOSED';
  int? get grace => (found?['lateGraceMinutes'] as num?)?.toInt();
  DateTime? get expected => DateTime.tryParse('${found?['expectedStartAt'] ?? ''}');
  Map<String, dynamic>? get invite => found?['invite'] as Map<String, dynamic>?;

  void _again() {
    _timer?.cancel();
    unawaited(read());
    _timer = Timer.periodic(ticketEvery, (_) => unawaited(read()));
  }

  Future<void> read() async {
    try {
      final answer = await api.get('/appointments/${Uri.encodeComponent(id)}/ticket${_looked ? '?opened=1' : ''}');
      _looked = false;
      if (_gone) return;
      found = answer;
      asOf = DateTime.now();
      stale = false;
    } on ApiError {
      if (_gone) return;
      stale = true;
    }
    notifyListeners();
  }

  /// The invitation as it was answered here, before the next read.
  void answered(Map<String, dynamic> invite) {
    found = {...?found, 'invite': invite};
    notifyListeners();
  }

  @override
  void dispose() {
    _gone = true;
    _timer?.cancel();
    _seen.dispose();
    super.dispose();
  }
}
