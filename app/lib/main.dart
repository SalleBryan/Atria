import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:go_router/go_router.dart';

import 'l10n/words.dart';
import 'api/acting.dart';
import 'api/api.dart';
import 'auth/auth.dart';
import 'auth/session.dart';
import 'config.dart';
import 'demo/demo.dart';
import 'patient/children.dart';
import 'patient/data.dart';
import 'patient/shell.dart';
import 'staff/account.dart';
import 'staff/availability.dart';
import 'staff/data.dart';
import 'staff/feedback.dart';
import 'staff/day_screen.dart';
import 'staff/audit.dart';
import 'staff/messages.dart';
import 'staff/reports.dart';
import 'staff/queue.dart';
import 'staff/roster.dart';
import 'staff/book_for_patient.dart';
import 'staff/patients.dart';
import 'staff/payments.dart';
import 'staff/shell.dart';
import 'staff/visit.dart';
import 'staff/week.dart';
import 'staff/density_rules.dart' show Range;
import 'staff/month_year.dart';
import 'prefs.dart';
import 'screens/account.dart';
import 'screens/finish_account.dart';
import 'screens/legal.dart';
import 'screens/passwords.dart';
import 'screens/sign_up.dart';
import 'screens/find_care.dart';
import 'screens/onboarding.dart';
import 'screens/booked.dart';
import 'screens/book_doctor.dart';
import 'screens/join_queue.dart';
import 'screens/home.dart';
import 'screens/sign_in.dart';
import 'screens/visit.dart';
import 'screens/visits.dart';
import 'theme/theme.dart';
import 'ui/layout.dart';
import 'ui/loading.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefs = await AppPrefs.load();
  final Session session;
  if (AtriaConfig.demo) {
    final auth = DemoAuth();
    session = Session(auth, DemoApi(auth));
  } else {
    final auth = CognitoAuth();
    session = Session(auth, HttpApi(auth));
  }
  runApp(AtriaApp(session: session, prefs: prefs));
  session.refresh();
}

/// Notifies when the session's place changes: loading, signed out, which
/// audience, or the gate (finish the record, restore the account).
class _Where extends ChangeNotifier {
  _Where(this.session) {
    session.addListener(_check);
  }
  final Session session;
  String _last = '';

  String get _now => switch (session.state) {
    SignedIn(:final me, :final audience) => 'in:${audience.name}:${_gate(me, audience) ?? ''}',
    final other => other.runtimeType.toString(),
  };

  void _check() {
    final now = _now;
    if (now != _last) {
      _last = now;
      notifyListeners();
    }
  }
}

/// Where a signed-in person must go before anything else, if anywhere.
String? _gate(Me me, Audience audience) {
  if (audience != Audience.patient) return null;
  if (me.deletion != null) return '/restore-account';
  if (me.missing.isNotEmpty) return '/finish-account';
  return null;
}

/// The app's own navigator, above the tab frames: a detail page opens here,
/// over its tab, so the frame underneath is never built twice.
final rootKey = GlobalKey<NavigatorState>();

GoRouter routerFor(Session session, AppPrefs prefs) {
  PatientStore? store;
  PatientStore storeFor() => store ??= (PatientStore(session.api)..reload());
  ChildrenStore? children;
  ChildrenStore childrenFor() => children ??= ChildrenStore(session);
  session.acting.addListener(() => store?.startOver());
  late final GoRouter router;
  StaffStore? staff;
  StaffStore staffFor() {
    final me = (session.state as SignedIn).me;
    if (staff case final StaffStore known) return known;
    final opened = staff = StaffStore(session.api, me);
    // A general practitioner's day is the queue, so they land there. Known only once the unit's types are read.
    unawaited(
      opened.load().then((_) {
        final here = staff == opened && router.state.uri.toString() == '/console';
        if (here && opened.queueFirst) router.go('/console/queue');
      }),
    );
    return opened;
  }

  Me? meNow() => switch (session.state) {
    SignedIn(:final me) => me,
    _ => null,
  };

  // The tabs draw their frame themselves, all on one page: moving between
  // them updates that page in place, and a detail page stacks above it.
  // (A ShellRoute's own navigator was built twice during some transitions.)
  Page<void> staffTab(GoRouterState state, Widget child) => NoTransitionPage(
    key: const ValueKey('staff-tabs'),
    child: StaffShell(store: staffFor(), location: state.matchedLocation, child: child),
  );
  Page<void> patientTab(GoRouterState state, Widget child) => NoTransitionPage(
    key: const ValueKey('patient-tabs'),
    child: PatientShell(
      store: storeFor(),
      family: childrenFor(),
      location: state.matchedLocation,
      initials: switch (session.state) {
        SignedIn(:final me) => initials(me.givenName, me.familyName),
        _ => '',
      },
      child: child,
    ),
  );

  session.addListener(() {
    if (session.state is! SignedIn) {
      store = null;
      staff = null;
      children?.dispose();
      children = null;
    }
  });

  // A link opened from outside (an email's "See my place") while the session
  // is still loading or signed out: kept, and followed once the patient is in.
  String? linked;

  return router = GoRouter(
    navigatorKey: rootKey,
    // Only where a person belongs moves the router, not every change to who
    // they are: re-reading GET /me after a name or email change must not
    // rebuild the screens they are on.
    refreshListenable: _Where(session),
    initialLocation: '/',
    redirect: (context, state) {
      final at = state.matchedLocation;
      const open = {
        '/welcome',
        '/sign-in',
        '/staff/sign-in',
        '/create-account',
        '/verify-email',
        '/forgot-password',
        '/staff/forgot-password',
        '/staff/new-password',
      };
      if (session.state is! SignedIn && at != '/' && !open.contains(at) && _linkable(at)) {
        linked = state.uri.toString();
      }
      // The terms can be read by anybody, signed in or not.
      if (at == '/legal') return null;
      return switch (session.state) {
        Loading() => at == '/' ? null : '/',
        SignedIn(:final me, :final audience) => switch (_gate(me, audience)) {
          final String gate => at == gate ? null : gate,
          null when audience == Audience.staff => at.startsWith('/console') ? null : '/console',
          null when linked != null && (at == '/' || open.contains(at)) => () {
            final to = linked;
            linked = null;
            return to;
          }(),
          null =>
            open.contains(at) ||
                    at == '/' ||
                    at == '/finish-account' ||
                    at == '/restore-account' ||
                    at.startsWith('/console')
                ? '/home'
                : null,
        },
        _ => open.contains(at) ? null : (prefs.onboarded ? '/sign-in' : '/welcome'),
      };
    },
    routes: [
      GoRoute(
        path: '/',
        builder: (_, _) => const Scaffold(body: Center(child: LoadingIndicator())),
      ),
      GoRoute(
        path: '/welcome',
        // Drawn in its own colours, whatever the theme, as the web's front page is.
        builder: (_, _) => Theme(
          data: atriaTheme(),
          child: OnboardingScreen(onSeen: prefs.markOnboarded),
        ),
      ),
      GoRoute(
        path: '/sign-in',
        builder: (_, state) {
          final (email, notice) = _sentWith(state);
          return SignInScreen(session: session, email: email, notice: notice);
        },
      ),
      GoRoute(
        path: '/create-account',
        builder: (_, _) => SignUpScreen(session: session),
      ),
      GoRoute(
        path: '/verify-email',
        builder: (_, state) {
          final (email, password, earlier) = switch (state.extra) {
            (final String email, final String password, final bool earlier) => (email, password, earlier),
            _ => (state.uri.queryParameters['email'] ?? '', null, true),
          };
          return VerifyEmailScreen(session: session, email: email, password: password, earlier: earlier);
        },
      ),
      GoRoute(
        path: '/forgot-password',
        builder: (_, state) => ForgotPasswordScreen(session: session, email: state.extra as String?),
      ),
      GoRoute(
        path: '/staff/forgot-password',
        builder: (_, state) =>
            ForgotPasswordScreen(session: session, audience: Audience.staff, email: state.extra as String?),
      ),
      GoRoute(
        path: '/finish-account',
        builder: (_, _) => switch (session.state) {
          SignedIn(:final me) => CompleteProfileScreen(session: session, me: me),
          _ => const SizedBox.shrink(),
        },
      ),
      GoRoute(
        path: '/restore-account',
        builder: (_, _) => switch (session.state) {
          SignedIn(:final me) => RestoreAccountScreen(session: session, me: me),
          _ => const SizedBox.shrink(),
        },
      ),
      GoRoute(
        path: '/staff/new-password',
        builder: (_, state) => NewStaffPasswordScreen(session: session, temporary: state.extra as String?),
      ),
      GoRoute(
        path: '/staff/sign-in',
        builder: (_, state) {
          final (email, notice) = _sentWith(state);
          return SignInScreen(session: session, audience: Audience.staff, email: email, notice: notice);
        },
      ),
      GoRoute(
        path: '/queue',
        builder: (_, state) => JoinQueueScreen(
          key: ValueKey(state.uri.queryParameters['unit']),
          store: storeFor(),
          unit: state.uri.queryParameters['unit'],
          phoneTexts: meNow()?.phoneE164?.isNotEmpty ?? false,
        ),
      ),
      GoRoute(
        // An older link to a place in the queue: a place is one of the visits.
        path: '/queue/:id',
        redirect: (_, state) => '/visits/${state.pathParameters['id']}',
      ),
      GoRoute(
        path: '/console',
        pageBuilder: (context, state) => staffTab(
          state,
          StaffDayScreen(
            key: ValueKey(state.uri.toString()),
            store: staffFor(),
            date: state.uri.queryParameters['date'],
            clinician: state.uri.queryParameters['clinician'],
          ),
        ),
        routes: [
          GoRoute(
            path: 'visits/:id',
            parentNavigatorKey: rootKey,
            builder: (_, state) => StaffVisitScreen(
              key: ValueKey(state.pathParameters['id']),
              store: staffFor(),
              id: state.pathParameters['id']!,
            ),
          ),
        ],
      ),
      GoRoute(
        path: '/console/patients',
        pageBuilder: (context, state) => staffTab(state, PatientsScreen(store: staffFor())),
        routes: [
          GoRoute(
            path: ':id',
            parentNavigatorKey: rootKey,
            builder: (_, state) => PatientRecordScreen(
              key: ValueKey(state.pathParameters['id']),
              store: staffFor(),
              id: state.pathParameters['id']!,
            ),
          ),
        ],
      ),
      GoRoute(
        path: '/console/book',
        parentNavigatorKey: rootKey,
        builder: (_, state) => BookForPatientScreen(
          store: staffFor(),
          patientId: state.uri.queryParameters['patient'],
          clinicianId: state.uri.queryParameters['clinician'],
        ),
      ),
      GoRoute(
        path: '/console/queue',
        pageBuilder: (context, state) => staffTab(state, StaffQueueScreen(store: staffFor())),
      ),
      GoRoute(
        path: '/console/roster',
        pageBuilder: (context, state) => staffTab(state, RosterScreen(store: staffFor())),
      ),
      GoRoute(
        path: '/console/availability',
        pageBuilder: (context, state) => staffTab(state, AvailabilityScreen(store: staffFor())),
      ),
      GoRoute(
        path: '/console/messages',
        pageBuilder: (context, state) =>
            staffTab(state, MessagesScreen(store: staffFor(), failed: state.uri.queryParameters['show'] == 'FAILED')),
      ),
      GoRoute(
        path: '/console/payments',
        // A doctor takes no part in a visit's fee.
        redirect: (context, state) => staffFor().role == StaffRole.clinician ? '/console' : null,
        pageBuilder: (context, state) => staffTab(state, PaymentsScreen(store: staffFor())),
      ),
      GoRoute(
        path: '/console/feedback',
        redirect: (context, state) =>
            staffFor().role == StaffRole.receptionist || !staffFor().me.qualityProgramme ? '/console' : null,
        pageBuilder: (context, state) => staffTab(state, FeedbackScreen(store: staffFor())),
      ),
      GoRoute(
        path: '/console/reports',
        pageBuilder: (context, state) => staffTab(state, ReportsScreen(store: staffFor())),
      ),
      GoRoute(
        path: '/console/audit',
        pageBuilder: (context, state) => staffTab(state, AuditScreen(store: staffFor())),
      ),
      GoRoute(
        path: '/console/account',
        // On a phone a part of the account is a page of its own, over the list.
        redirect: (context, state) {
          final part = StaffAccountSection.named(state.uri.queryParameters['section']);
          return part == null || context.isTablet ? null : '/console/account/${part.name}';
        },
        pageBuilder: (context, state) => staffTab(
          state,
          StaffAccountScreen(
            session: session,
            store: staffFor(),
            open: StaffAccountSection.named(state.uri.queryParameters['section']),
          ),
        ),
        routes: [
          GoRoute(
            path: ':part',
            parentNavigatorKey: rootKey,
            redirect: (_, state) =>
                StaffAccountSection.named(state.pathParameters['part']) == null ? '/console/account' : null,
            builder: (_, state) => StaffAccountPartScreen(
              part: StaffAccountSection.named(state.pathParameters['part'])!,
              session: session,
              store: staffFor(),
            ),
          ),
        ],
      ),
      GoRoute(
        path: '/console/week',
        pageBuilder: (context, state) => staffTab(
          state,
          StaffWeekScreen(
            key: ValueKey(state.uri.toString()),
            store: staffFor(),
            date: state.uri.queryParameters['date'],
            clinician: state.uri.queryParameters['clinician'],
          ),
        ),
      ),
      for (final range in const [Range.month, Range.year])
        GoRoute(
          path: range.path,
          pageBuilder: (context, state) => staffTab(
            state,
            StaffLongScreen(
              range,
              key: ValueKey(state.uri.toString()),
              store: staffFor(),
              date: state.uri.queryParameters['date'],
              clinician: state.uri.queryParameters['clinician'],
            ),
          ),
        ),
      GoRoute(
        path: '/home',
        pageBuilder: (context, state) => patientTab(state, HomeScreen(store: storeFor())),
      ),
      GoRoute(
        path: '/find-care',
        pageBuilder: (context, state) => patientTab(
          state,
          FindCareScreen(
            store: storeFor(),
            query: state.uri.queryParameters['q'] ?? '',
            clinician: state.uri.queryParameters['clinician'],
            specialty: state.uri.queryParameters['specialty'],
            clinic: state.uri.queryParameters['clinic'],
            language: state.uri.queryParameters['language'],
            phoneTexts: meNow()?.phoneE164?.isNotEmpty ?? false,
          ),
        ),
        routes: [
          GoRoute(
            path: ':id',
            parentNavigatorKey: rootKey,
            builder: (_, state) => BookDoctorScreen(
              key: ValueKey(state.pathParameters['id']),
              id: state.pathParameters['id']!,
              store: storeFor(),
            ),
          ),
        ],
      ),
      GoRoute(
        path: '/booked/:id',
        pageBuilder: (context, state) =>
            patientTab(state, BookedScreen(id: state.pathParameters['id']!, store: storeFor(), me: meNow())),
      ),
      GoRoute(
        path: '/account',
        // On a phone a part of the account is a page of its own, over the list.
        redirect: (context, state) {
          final part = AccountSection.named(state.uri.queryParameters['section']);
          return part == null || context.isTablet ? null : '/account/${part.name}';
        },
        pageBuilder: (context, state) => patientTab(
          state,
          AccountScreen(
            session: session,
            store: storeFor(),
            family: childrenFor(),
            open: AccountSection.named(state.uri.queryParameters['section']),
          ),
        ),
        routes: [
          GoRoute(
            path: ':part',
            parentNavigatorKey: rootKey,
            redirect: (context, state) {
              final part = AccountSection.named(state.pathParameters['part']);
              if (part == null) return '/account';
              return context.isTablet ? '/account?section=${part.name}' : null;
            },
            builder: (_, state) => AccountPartScreen(
              part: AccountSection.named(state.pathParameters['part'])!,
              session: session,
              store: storeFor(),
              family: childrenFor(),
            ),
          ),
        ],
      ),
      GoRoute(
        path: '/legal',
        builder: (_, state) => LegalScreen(privacy: state.uri.queryParameters['doc'] == 'privacy'),
      ),
      GoRoute(
        path: '/visits',
        // On a phone a visit is a page of its own, over the list.
        redirect: (context, state) {
          final open = state.uri.queryParameters['open'];
          return open == null || context.isTablet ? null : '/visits/$open${_cancels(state) ? '?cancel=1' : ''}';
        },
        pageBuilder: (context, state) => patientTab(
          state,
          VisitsScreen(
            store: storeFor(),
            me: meNow(),
            past: state.uri.queryParameters['show'] == 'past',
            open: state.uri.queryParameters['open'],
            cancel: _cancels(state),
          ),
        ),
        routes: [
          GoRoute(
            path: ':id',
            parentNavigatorKey: rootKey,
            // On a tablet it is read beside the list.
            redirect: (context, state) => context.isTablet
                ? '/visits?open=${state.pathParameters['id']}${_cancels(state) ? '&cancel=1' : ''}'
                : null,
            builder: (_, state) => VisitScreen(
              key: ValueKey(state.pathParameters['id']),
              id: state.pathParameters['id']!,
              store: storeFor(),
              me: meNow(),
              cancel: _cancels(state),
            ),
          ),
        ],
      ),
    ],
  );
}

class AtriaApp extends StatefulWidget {
  AtriaApp({super.key, required this.session, AppPrefs? prefs}) : prefs = prefs ?? AppPrefs(onboarded: true);
  final Session session;
  final AppPrefs prefs;

  @override
  State<AtriaApp> createState() => _AtriaAppState();
}

class _AtriaAppState extends State<AtriaApp> {
  late final GoRouter router = routerFor(widget.session, widget.prefs);
  Language language = Reading.language;

  /// The language last seen on the account, so that a later choice here is never undone by it.
  String? saved;

  @override
  void initState() {
    super.initState();
    widget.prefs.addListener(_read);
    widget.session.addListener(_know);
  }

  @override
  void dispose() {
    widget.prefs.removeListener(_read);
    widget.session.removeListener(_know);
    super.dispose();
  }

  /// Another language: every page is drawn again, and the account keeps it, so
  /// that texts and emails come in it too.
  void _read() {
    if (language == Reading.language) return;
    language = Reading.language;
    if (mounted) drawAgain(context);
    if (widget.session.state case SignedIn(:final me) when me.preferredLanguage != language.code) _keep();
  }

  void _keep() => unawaited(
    widget.session.api
        .send('PATCH', '/me', {'preferredLanguage': saved = language.code})
        .then<void>((_) => widget.session.refresh())
        // The pages are in the new language already; it is only not kept on the account.
        .catchError((Object _) {}),
  );

  /// The account's own choice wins when somebody signs in. One without any
  /// takes the language being read (web: LanguageProvider).
  void _know() {
    final state = widget.session.state;
    if (state is! SignedIn) return saved = null;
    final theirs = state.me.preferredLanguage;
    if (theirs == null && saved == null) {
      if (state.audience == Audience.patient && state.me.missing.isEmpty) _keep();
    } else if (theirs != null && theirs != saved) {
      saved = theirs;
      if (Language.of(theirs) case final next?) unawaited(widget.prefs.readIn(next));
    }
  }

  @override
  Widget build(BuildContext context) => ActingScope(
    acting: widget.session.acting,
    child: PrefsScope(
      prefs: widget.prefs,
      child: ListenableBuilder(
        listenable: widget.prefs,
        builder: (context, _) => MaterialApp.router(
          title: 'Atria',
          theme: atriaTheme(),
          darkTheme: atriaTheme(Brightness.dark),
          themeMode: widget.prefs.theme,
          routerConfig: router,
          // Material has no Pidgin of its own; its few words are then English,
          // and British, whose weeks start on Monday as Atria's do.
          locale: Reading.language == Language.fr ? const Locale('fr') : const Locale('en', 'GB'),
          supportedLocales: const [Locale('en', 'GB'), Locale('fr')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          debugShowCheckedModeBanner: false,
          // The phone's own bar is read on whichever ground is under it.
          builder: (context, page) => AnnotatedRegion<SystemUiOverlayStyle>(
            value: Theme.of(context).brightness == Brightness.dark
                ? SystemUiOverlayStyle.light
                : SystemUiOverlayStyle.dark,
            child: page!,
          ),
        ),
      ),
    ),
  );
}

/// A link that asked to cancel the visit it leads to.
bool _cancels(GoRouterState state) => state.uri.queryParameters['cancel'] == '1';

/// Where a link from outside may lead: a patient's own screens.
/// An email and a word from the page that sent somebody to sign in.
(String?, String?) _sentWith(GoRouterState state) => switch (state.extra) {
  (final String email, final String notice) => (email, notice),
  _ => (null, null),
};

bool _linkable(String at) => const ['/visits', '/queue', '/home', '/find-care', '/account'].any(at.startsWith);
