import 'dart:io';
import 'dart:ui' as ui;

import 'package:atria/api/api.dart';
import 'package:atria/auth/auth.dart';
import 'package:atria/auth/session.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/main.dart';
import 'package:atria/prefs.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

/// The sizes every screen is held to: phones, folds and tablets.
const sizes = <String, Size>{
  'fold-closed': Size(344, 882),
  'phone-small': Size(375, 667),
  'phone': Size(412, 915),
  'fold-open': Size(540, 720),
  'tablet': Size(768, 1024),
  'tablet-wide': Size(1024, 1366),
  'fold-wide': Size(853, 1280),
};

Future<void> loadFonts() async {
  for (final (family, file) in const [('Outfit', 'Outfit.ttf'), ('PlusJakartaSans', 'PlusJakartaSans.ttf')]) {
    final bytes = await File('assets/fonts/$file').readAsBytes();
    await (FontLoader(family)..addFont(Future.value(ByteData.sublistView(bytes)))).load();
  }
}

/// The demo's API, with a connection that can be lost.
class Line implements Api {
  Line(this.api);
  final DemoApi api;
  bool down = false;

  /// How often the next readings of who is signed in are lost.
  int noMe = 0;

  /// Answers given to the next changes, in turn, before the demo's own.
  final refusals = <ApiError>[];

  void _check(String path) {
    if (down && !path.startsWith('/me')) throw ApiError(0, 'No connection. Check it and try again.');
  }

  @override
  Future<Map<String, dynamic>> get(String path) async {
    _check(path);
    if (path == '/me' && noMe > 0) {
      noMe--;
      throw ApiError(0, 'No connection. Check it and try again.');
    }
    return api.get(path);
  }

  @override
  Future<String> text(String path) async {
    _check(path);
    return api.text(path);
  }

  @override
  Future<Map<String, dynamic>> send(String method, String path, [Object? body, Map<String, String>? headers]) async {
    _check(path);
    if (refusals.isNotEmpty) throw refusals.removeAt(0);
    return api.send(method, path, body, headers);
  }
}

/// The whole app at one size, signed in to the demo hospital.
class Shown {
  Shown(this.tester, this.size, {this.words = 1});
  final WidgetTester tester;
  final Size size;

  /// How much larger the phone's own text setting makes the words.
  final double words;
  final auth = DemoAuth();
  late final api = DemoApi(auth);
  late final line = Line(api);
  final _picture = GlobalKey();

  void _hold() {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = size;
    tester.platformDispatcher.textScaleFactorTestValue = words;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearAllTestValues);
  }

  /// The first launch: nobody signed in, and the tour not seen yet.
  Future<void> firstLaunch({AppPrefs? prefs}) async {
    _hold();
    final session = Session(auth, line);
    await tester.pumpWidget(
      RepaintBoundary(
        key: _picture,
        child: AtriaApp(session: session, prefs: prefs ?? AppPrefs(onboarded: false)),
      ),
    );
    final read = session.refresh();
    await settle();
    await read;
    await settle();
  }

  Future<void> open(
    String place, {
    Audience audience = Audience.patient,
    String email = 'amina@example.com',
    void Function(DemoApi api)? before,
  }) async {
    _hold();
    before?.call(api);
    final session = Session(auth, line);
    final signedIn = auth.signIn(audience, email, 'demo');
    await tester.pump(const Duration(seconds: 1));
    await signedIn;
    await tester.pumpWidget(
      RepaintBoundary(
        key: _picture,
        child: AtriaApp(session: session),
      ),
    );
    final read = session.refresh();
    await settle();
    await read;
    await settle();
    await go(place);
  }

  Future<void> go(String place) async {
    GoRouter.of(tester.element(find.byType(Scaffold).first)).go(place);
    await settle();
  }

  /// The demo answers within half a second, and nothing here moves for longer
  /// than that. A loader never stops, so this never waits for stillness.
  Future<void> settle() async {
    for (var i = 0; i < 16; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  /// Saves what is shown, when ATRIA_SHOTS names a folder: a picture of every
  /// screen at every size, without a phone.
  Future<void> shoot(String name) async {
    final folder = Platform.environment['ATRIA_SHOTS'];
    if (folder == null) return;
    debugDisableShadows = false;
    try {
      await _save('$folder/$name.png');
    } finally {
      debugDisableShadows = true;
    }
  }

  Future<void> _save(String file) async {
    _picture.currentContext!.findRenderObject()!.markNeedsPaint();
    await tester.runAsync(() async {
      await Future<void>.delayed(const Duration(milliseconds: 60)); // the icons are decoded off the test's clock
    });
    await tester.pump(const Duration(milliseconds: 100));
    await tester.runAsync(() async {
      final boundary = _picture.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      final image = await boundary.toImage(pixelRatio: 1.5);
      final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
      await File(file).writeAsBytes(bytes!.buffer.asUint8List());
    });
  }
}
