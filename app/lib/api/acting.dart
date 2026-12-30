import 'package:flutter/widgets.dart';

import 'api.dart';

/// The child a guardian is looking after at the moment (ADR 0039; web:
/// api/acting.ts). While one is chosen, every request but those about the
/// account itself names them, and the same pages show and book the child's
/// visits. Forgotten on signing out.
class Acting extends ChangeNotifier {
  ({String id, String givenName})? _child;
  ({String id, String givenName})? get child => _child;

  /// For a child, or with nothing, for the signed-in person again.
  void lookAfter([String? id, String givenName = '']) {
    if (id == _child?.id) return;
    _child = id == null ? null : (id: id, givenName: givenName);
    notifyListeners();
  }

  static final _account = RegExp(r'^/me(/|\?|$)');

  /// Who a request is for. An account is always one's own.
  Map<String, String>? headers(String path, [Map<String, String>? others]) {
    final child = _child;
    return child == null || _account.hasMatch(path) ? others : {...?others, 'X-Atria-For': child.id};
  }
}

/// Every request, said to be for whoever is being looked after.
class ActingApi implements Api {
  ActingApi(this.inner, this.acting);
  final Api inner;
  final Acting acting;

  @override
  Future<Map<String, dynamic>> get(String path) {
    final headers = acting.headers(path);
    return headers == null ? inner.get(path) : inner.send('GET', path, null, headers);
  }

  @override
  Future<Map<String, dynamic>> send(String method, String path, [Object? body, Map<String, String>? headers]) =>
      inner.send(method, path, body, acting.headers(path, headers));
}

/// Tells the pages whose visits they are about.
class ActingScope extends InheritedNotifier<Acting> {
  const ActingScope({super.key, required Acting acting, required super.child}) : super(notifier: acting);

  /// The child's given name, or null when the visits are one's own.
  static String? nameOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ActingScope>()?.notifier?.child?.givenName;
}
