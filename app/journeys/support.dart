import 'dart:convert';
import 'dart:io';
import 'dart:ui' show ImageByteFormat;

import 'package:atria/api/api.dart';
import 'package:atria/auth/auth.dart';
import 'package:atria/auth/session.dart';
import 'package:atria/config.dart';
import 'package:atria/main.dart';
import 'package:atria/prefs.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show OffsetLayer;
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;

import '../test/support/screens.dart' show loadFonts;

/// Whole journeys through the app as it ships, against the API's own code
/// (tools/local_api.py): real requests, in real time. Cognito's sign-in is not
/// part of them; everybody arrives with the token it would have given.
void journeys(void Function() body) {
  LiveTestWidgetsFlutterBinding.ensureInitialized();
  HttpOverrides.global = null; // Flutter's tests answer every request themselves otherwise.
  setUpAll(loadFonts);
  setUp(() async {
    // The hospital as it opened: nothing another journey booked, and nobody it left waiting.
    expect((await http.post(Uri.parse('${AtriaConfig.apiBase}/local/start-over'))).statusCode, 200);
  });
  body();
}

/// Signed in already. Whatever else the app would ask of Cognito is a fault in a journey.
class _TokenAuth implements Auth {
  _TokenAuth(this._token, this.audience);
  final String _token;
  @override
  final Audience audience;

  @override
  Future<String?> accessToken() async => _token;

  @override
  dynamic noSuchMethod(Invocation invocation) => fail('Cognito was asked for ${invocation.memberName}');
}

/// The API, noting answers that should never happen.
class _Watched implements Api {
  _Watched(this._api, this._wrong);
  final Api _api;
  final List<String> _wrong;

  Future<T> _watch<T>(String what, Future<T> answer) async {
    try {
      return await answer;
    } on ApiError catch (e) {
      if (e.status == 0 || e.status == 400 || e.status >= 500) _wrong.add('${e.status} $what');
      rethrow;
    }
  }

  @override
  Future<Map<String, dynamic>> get(String path) => _watch('GET $path', _api.get(path));

  @override
  Future<Map<String, dynamic>> send(String method, String path, [Object? body, Map<String, String>? headers]) =>
      _watch('$method $path', _api.send(method, path, body, headers));
}

const _phone = Size(412, 915);

/// Somebody with the app in their hand. One at a time holds the screen.
class Someone {
  Someone._(this._tester, this.name, this._auth);
  final WidgetTester _tester;

  /// As a list shows them: every patient has a name of their own.
  final String name;
  final _TokenAuth _auth;
  final wrong = <String>[];

  /// "patient" is a new one each time. A colleague is named as they sign in: "k.ngassa".
  static Future<Someone> signIn(WidgetTester tester, String who) async {
    final answer = await http.post(Uri.parse('${AtriaConfig.apiBase}/local/sign-in'), body: jsonEncode({'as': who}));
    final said = jsonDecode(answer.body) as Map<String, dynamic>;
    final audience = who == 'patient' ? Audience.patient : Audience.staff;
    return Someone._(tester, said['name'] as String, _TokenAuth(said['accessToken'] as String, audience));
  }

  /// Opens the app, as after a day away, and goes to a page.
  Future<void> open([String? place]) async {
    // What the app is told of its screen, and what it is drawn on.
    _tester.view.devicePixelRatio = 1;
    _tester.view.physicalSize = _phone;
    addTearDown(_tester.view.reset);
    await _tester.binding.setSurfaceSize(_phone);
    final session = Session(_auth, _Watched(HttpApi(_auth), wrong));
    await _tester.pumpWidget(AtriaApp(key: UniqueKey(), session: session, prefs: AppPrefs(onboarded: true)));
    await session.refresh();
    expect(session.state, isA<SignedIn>());
    await see(find.byType(Scaffold));
    if (place != null) GoRouter.of(_tester.element(find.byType(Scaffold).first)).go(place);
    await _tester.pump(const Duration(milliseconds: 500));
  }

  /// Waits for something to be on the page, as long as a slow connection may take.
  Future<Finder> see(Finder what, {int atLeast = 1}) async {
    final until = DateTime.now().add(const Duration(seconds: 30));
    while (what.evaluate().length < atLeast) {
      if (DateTime.now().isAfter(until)) {
        await picture('failed');
        fail('Not on the page: $what\nIt says:\n${page()}');
      }
      await _tester.pump(const Duration(milliseconds: 100));
    }
    return what;
  }

  /// Waits for these words, whether or not the page sets them in capitals.
  Future<void> says(String words) =>
      see(find.textContaining(RegExp(RegExp.escape(words), caseSensitive: false), findRichText: true));

  /// Presses what can be reached by a finger: brought into view first, and not while it moves.
  /// Of several alike, the first, or the one with this [number].
  Future<void> press(Finder what, {int number = 0}) async {
    final until = DateTime.now().add(const Duration(seconds: 30));
    while (true) {
      await see(what, atLeast: number + 1);
      // To the middle, where neither a page's title nor the menu lies over it.
      await Scrollable.ensureVisible(what.evaluate().elementAt(number), alignment: .5);
      await _tester.pump(const Duration(milliseconds: 600));
      // A list may have been read again meanwhile, and hold fewer for a moment.
      if (what.evaluate().length > number) {
        final reached = what.at(number).hitTestable();
        if (reached.evaluate().isNotEmpty) {
          await _tester.tap(reached);
          await _tester.pump(const Duration(milliseconds: 400));
          return;
        }
      }
      if (DateTime.now().isAfter(until)) {
        await picture('failed');
        fail('Out of reach: $what\nIt says:\n${page()}');
      }
    }
  }

  /// Turns what is turned sideways, a week of days say, to its next page.
  Future<void> swipeOn(Finder pages) async {
    await _tester.fling(pages, const Offset(-250, 0), 1200);
    await _tester.pump(const Duration(milliseconds: 100));
    await _tester.pump(const Duration(milliseconds: 900));
  }

  Future<void> write(Finder field, String words) async {
    await see(field);
    await Scrollable.ensureVisible(field.evaluate().first, alignment: .5);
    await _tester.enterText(field.first, words);
    await _tester.pump(const Duration(milliseconds: 200));
  }

  /// The two parts of a line on the page, by its shape.
  (String, String) read(RegExp shape) {
    for (final e in find.byWidgetPredicate((w) => w is RichText).evaluate()) {
      final found = shape.firstMatch((e.widget as RichText).text.toPlainText());
      if (found != null) return (found[1]!, found[2]!);
    }
    fail('No line like $shape\nIt says:\n${page()}');
  }

  /// Keeps what is on the screen in build/journeys, to look at after a failure.
  Future<void> picture(String called) async {
    final layer = _tester.binding.renderViews.first.debugLayer! as OffsetLayer;
    final image = await layer.toImage(Offset.zero & _phone);
    final bytes = await image.toByteData(format: ImageByteFormat.png);
    final file = await File('build/journeys/$called.png').create(recursive: true);
    await file.writeAsBytes(bytes!.buffer.asUint8List());
  }

  /// Every word on the page, for a failure to show.
  String page() => find
      .byWidgetPredicate((w) => w is RichText)
      .evaluate()
      .map((e) => (e.widget as RichText).text.toPlainText())
      .where((t) => t.trim().length > 1)
      .join(' | ');
}

void nothingWrong(List<Someone> people) => expect([for (final p in people) ...p.wrong], isEmpty);
