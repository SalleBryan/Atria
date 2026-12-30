import 'package:atria/api/acting.dart';
import 'package:atria/demo/demo.dart';
import 'package:atria/patient/children.dart';
import 'package:atria/patient/shell.dart';
import 'package:atria/screens/join_queue.dart';
import 'package:atria/ui/care.dart';
import 'package:atria/ui/care_field.dart';
import 'package:atria/ui/care_page.dart';
import 'package:atria/ui/care_select.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/screens.dart';

void two(DemoApi api) => api.family
  ..add('Junior', '2015-05-03')
  ..add('Marie-Claire', '2021-11-20', relation: 'GUARDIAN');

Finder pill(String label) => find.widgetWithText(CarePill, label);
Finder row(String label) => find.widgetWithText(CareRow, label);
Finder field(String label) => find.byWidgetPredicate((w) => w is CareField && w.label == label);
Finder whose() => find.bySemanticsLabel(RegExp('^Booking and visits for .* Change'));

Future<void> tap(WidgetTester tester, Shown app, Finder what) async {
  await Scrollable.maybeOf(tester.element(what.first))?.position
      .ensureVisible(tester.renderObject(what.first), alignment: .4);
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(what.first);
  await app.settle();
}

Future<void> write(WidgetTester tester, String label, String words) async {
  await tester.enterText(find.descendant(of: field(label), matching: find.byType(TextField)), words);
  await tester.pump(const Duration(milliseconds: 100));
}

Future<void> pick(WidgetTester tester, Shown app, String name) async {
  await tester.tap(whose());
  await app.settle();
  await tap(tester, app, row(name));
}

void main() {
  setUpAll(loadFonts);

  for (final MapEntry(key: name, value: size) in sizes.entries) {
    testWidgets('the children, and whose visits are shown, on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/account?section=children', before: two);
      expect(find.text('Junior Ngo'), findsOneWidget);
      expect(find.textContaining('until they are 18'), findsOneWidget);
      await app.shoot('children-$name');
      await app.go('/home');
      expect(whose(), findsOneWidget);
      await tester.tap(whose());
      await app.settle();
      await app.shoot('children-whose-$name');
      await tap(tester, app, row('Junior Ngo'));
      await app.shoot('children-home-$name');
      expect(find.text('Junior'), findsOneWidget);
    });

    testWidgets('a child is added, on $name', (tester) async {
      final app = Shown(tester, size);
      await app.open('/account?section=children');
      expect(find.text('Book for your child from your own account'), findsOneWidget);
      await app.shoot('children-none-$name');
      await tap(tester, app, pill('Add a child'));
      await tap(tester, app, pill('Add the child'));
      expect(find.text('Say who you are to the child.'), findsOneWidget);
      await app.shoot('children-add-$name');
      await write(tester, "Child's given name", 'Samuel');
      await write(tester, "Child's family name", 'Ngo');
      await write(tester, "Child's date of birth", '04022016');
      await tap(tester, app, find.byType(CareSelect<Relation?>));
      await tap(tester, app, find.text('You are their parent').last);
      await tap(tester, app, find.textContaining('I am responsible for this child'));
      await tap(tester, app, pill('Add the child'));
      expect(find.text('Samuel is added'), findsOneWidget);
      await app.shoot('children-added-$name');
      await tap(tester, app, pill('Book for Samuel'));
      expect(app.api.family.children.single['dateOfBirth'], '2016-02-04');
      expect(tester.widget<PatientShell>(find.byType(PatientShell)).location, '/find-care');
      expect(find.text('Samuel'), findsOneWidget);
    });
  }

  testWidgets('in larger words nothing is cut', (tester) async {
    final app = Shown(tester, sizes['phone-small']!, words: 1.6);
    await app.open('/account/children', before: two);
    await app.shoot('children-large');
    await app.go('/home');
    await pick(tester, app, 'Marie-Claire Ngo');
    await app.shoot('children-home-large');
  });

  testWidgets("nobody's switch is shown to somebody without children", (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/home');
    expect(whose(), findsNothing);
  });

  testWidgets("the child's visits are theirs alone, and come and go with the switch", (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/visits', before: two);
    final own = app.api.hospital.appointments.where((a) => a['patientProfileId'] == 'pp-preview').length;
    expect(own, greaterThan(0));
    expect(find.textContaining('Mbarga'), findsWidgets);
    await pick(tester, app, 'Junior Ngo');
    await app.go('/visits');
    expect(find.textContaining('Mbarga'), findsNothing);
    expect(app.api.hospital.asked, 'pp-child-1');
    await pick(tester, app, 'Me');
    await app.go('/visits');
    expect(find.textContaining('Mbarga'), findsWidgets);
    expect(app.api.hospital.asked, 'pp-preview');
  });

  testWidgets('a visit booked for a child is on the child, and the last line says who for', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/home', before: two);
    await pick(tester, app, 'Junior Ngo');
    await app.go('/queue');
    final dock = find.byType(CareDock);
    if (find.descendant(of: dock, matching: find.text('For Junior')).evaluate().isEmpty) {
      final session = find.byType(SessionOption);
      await tap(tester, app, session);
    }
    expect(find.descendant(of: dock, matching: find.text('For Junior')), findsOneWidget);
    await app.shoot('children-dock');
    await tap(tester, app, find.descendant(of: dock, matching: find.byType(CarePill)));
    final made = app.api.hospital.appointments.where((a) => a['patientProfileId'] == 'pp-child-1');
    expect(made, hasLength(1));
  });

  testWidgets('a code that does not work is said in words', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/account/children');
    await tap(tester, app, pill('Add a child'));
    await tap(tester, app, find.text('Has an account'));
    await write(tester, 'Their code', 'WRONG');
    await tap(tester, app, find.byType(CareSelect<Relation?>));
    await tap(tester, app, find.text('You are a relative').last);
    await tap(tester, app, find.textContaining('I am responsible for this child'));
    await tap(tester, app, pill('Add the child'));
    expect(find.textContaining('That code does not work.'), findsOneWidget);
    await write(tester, 'Their code', 'K7QM-4XTP');
    await tap(tester, app, pill('Add the child'));
    expect(find.text('Samuel is added'), findsOneWidget);
  });

  testWidgets('a child is let go only with no visit to come, and is then nobody to act for', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/home', before: two);
    await pick(tester, app, 'Junior Ngo');
    final visit = app.api.hospital.appointments.firstWhere((a) => a['state'] == 'BOOKED');
    final whoseVisit = visit['patientProfileId'];
    visit['patientProfileId'] = 'pp-child-1';
    await app.go('/account/children');
    await tap(tester, app, pill('Stop looking after'));
    await tap(tester, app, pill('Stop looking after').last);
    expect(find.textContaining('They still have a visit to come.'), findsOneWidget);
    visit['patientProfileId'] = whoseVisit;
    await tap(tester, app, pill('Stop looking after').last);
    expect(find.text('Junior Ngo'), findsNothing);
    await app.go('/home');
    expect(find.text('Me'), findsOneWidget);
  });

  testWidgets('one who came of age is private, and as many as allowed is said', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open(
      '/account/children',
      before: (api) => api.family
        ..add('Estelle', '2008-03-14', ofAge: true)
        ..most = 1,
    );
    expect(find.text('Now of age. Their visits are private to them.'), findsOneWidget);
    expect(pill('See visits'), findsNothing);
    expect(pill('Add another child'), findsNothing);
    expect(find.textContaining('can look after 1 child.'), findsOneWidget);
    await app.go('/home');
    expect(whose(), findsNothing);
  });

  testWidgets('somebody under age gets a code to give, or sees who books for them', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open('/account/children', before: (api) => api.family.underAge = true);
    expect(find.text('Your guardian'), findsWidgets);
    await tap(tester, app, pill('Get a code'));
    expect(find.text('K7QM-4XTP'), findsOneWidget);
    await app.shoot('children-code');
  });

  testWidgets('a guardian who is linked is named', (tester) async {
    final app = Shown(tester, sizes['phone']!);
    await app.open(
      '/account/children',
      before: (api) => api.family
        ..underAge = true
        ..guardian = {'givenName': 'Rose', 'familyName': 'Ngo', 'relation': 'PARENT'},
    );
    expect(find.text('Rose Ngo'), findsOneWidget);
    expect(pill('Get a code'), findsNothing);
  });

  test('every request names the child, but those about the account', () {
    final acting = Acting();
    expect(acting.headers('/appointments'), isNull);
    acting.lookAfter('c-1', 'Junior');
    expect(acting.headers('/appointments', {'A': 'b'}), {'A': 'b', 'X-Atria-For': 'c-1'});
    expect(acting.headers('/me'), isNull);
    expect(acting.headers('/me/children'), isNull);
    expect(acting.headers('/messages'), {'X-Atria-For': 'c-1'});
  });
}
