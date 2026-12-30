import 'dart:convert';
import 'dart:io';

import 'package:atria/staff/desk_notice_words.dart';
import 'package:flutter_test/flutter_test.dart';

/// The app and the web read out the same notice, word for word and at the
/// same version: what somebody agreed to does not depend on the screen.
void main() {
  for (final language in ['en', 'fr', 'pcm']) {
    test('the notice read aloud in $language is the web\'s', () {
      final web = jsonDecode(
        File('../web/src/i18n/locales/$language/deskNotice.json').readAsStringSync(),
      ) as Map<String, dynamic>;
      final app = deskNoticeWords[language]!;
      expect(app.version, web['version']);
      expect(app.own, web['own']);
      expect(app.ownAsk, web['ownAsk']);
      expect(app.child, web['child']);
      expect(app.childAsk, web['childAsk']);
    });
  }
}
