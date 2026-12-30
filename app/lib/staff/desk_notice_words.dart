// Generated from web/src/i18n/locales/<language>/deskNotice.json, so the app and
// the web read out the same words; test/desk_notice_test.dart holds the two
// together. Draft: the hospital and a lawyer have not approved them yet, and a
// native speaker has to read the Pidgin.

/// The privacy notice as it is read aloud at the desk (FR-PRV-01, ADR 0044), in
/// one language. `{{hospital}}` stands for the hospital's name.
typedef DeskNoticeWords = ({String version, List<String> own, String ownAsk, List<String> child, String childAsk});

const deskNoticeWords = <String, DeskNoticeWords>{
  'en': (
    version: '0.1',
    own: [
      '{{hospital}} uses Atria to book your visits and remind you of them. For that we keep your name, date of birth, mobile number, visits and payments.',
      'Staff see them only for their work, and Atria records who does. The companies that store them and send our messages handle them too. We never sell them.',
      'They are stored in the United States, outside Cameroon.',
      'We keep them until you ask us to delete them. Your name and number are erased 30 days later. Your past visits stay, without your name.',
      'You can ask here at any time to see, correct or delete them, or to read the full notice.',
    ],
    ownAsk: 'Do you agree?',
    child: [
      "{{hospital}} uses Atria to book your child's visits and remind you of them. For that we keep their name, date of birth, a mobile number, their visits and payments.",
      'Staff see them only for their work, and Atria records who does. The companies that store them and send our messages handle them too. We never sell them.',
      'They are stored in the United States, outside Cameroon.',
      'We keep them until you ask us to delete them. The name and number are erased 30 days later. Past visits stay, without the name.',
      'You can ask here at any time to see, correct or delete them, or to read the full notice.',
    ],
    childAsk: 'Do you agree, as their parent or guardian?',
  ),
  'fr': (
    version: '0.1',
    own: [
      '{{hospital}} utilise Atria pour réserver vos visites et vous les rappeler. Pour cela, nous gardons votre nom, votre date de naissance, votre numéro de mobile, vos visites et vos paiements.',
      'Le personnel ne les consulte que pour son travail, et Atria note qui le fait. Les entreprises qui les stockent et envoient nos messages les traitent aussi. Nous ne les vendons jamais.',
      'Elles sont stockées aux États-Unis, hors du Cameroun.',
      "Nous les gardons jusqu'à ce que vous demandiez leur suppression. Votre nom et votre numéro sont effacés 30 jours plus tard. Vos visites passées restent, sans votre nom.",
      'Vous pouvez demander ici, à tout moment, à les voir, les corriger ou les supprimer, ou à lire la notice complète.',
    ],
    ownAsk: "Êtes-vous d'accord ?",
    child: [
      '{{hospital}} utilise Atria pour réserver les visites de votre enfant et vous les rappeler. Pour cela, nous gardons son nom, sa date de naissance, un numéro de mobile, ses visites et les paiements.',
      'Le personnel ne les consulte que pour son travail, et Atria note qui le fait. Les entreprises qui les stockent et envoient nos messages les traitent aussi. Nous ne les vendons jamais.',
      'Elles sont stockées aux États-Unis, hors du Cameroun.',
      "Nous les gardons jusqu'à ce que vous demandiez leur suppression. Le nom et le numéro sont effacés 30 jours plus tard. Les visites passées restent, sans le nom.",
      'Vous pouvez demander ici, à tout moment, à les voir, les corriger ou les supprimer, ou à lire la notice complète.',
    ],
    childAsk: "Êtes-vous d'accord, en tant que parent ou tuteur ?",
  ),
  'pcm': (
    version: '0.1',
    own: [
      '{{hospital}} di use Atria for book your visits and remind you for dem. For dat one we di keep your name, the day dem born you, your phone number, your visits and wetin you pay.',
      'Staff di look dem only for their work, and Atria di write who look. The companies weh di keep dem and send our messages di handle dem too. We no di ever sell dem.',
      'Dem di keep dem for United States, outside Cameroon.',
      'We go keep dem till you ask we for delete dem. 30 days after, your name and number go comot. Your old visits go stay, without your name.',
      'You fit ask for here any time for see, correct or delete dem, or for read the full notice.',
    ],
    ownAsk: 'You gree?',
    child: [
      '{{hospital}} di use Atria for book your pikin e visits and remind you for dem. For dat one we di keep e name, the day dem born e, one phone number, e visits and wetin dem pay.',
      'Staff di look dem only for their work, and Atria di write who look. The companies weh di keep dem and send our messages di handle dem too. We no di ever sell dem.',
      'Dem di keep dem for United States, outside Cameroon.',
      'We go keep dem till you ask we for delete dem. 30 days after, the name and number go comot. Old visits go stay, without the name.',
      'You fit ask for here any time for see, correct or delete dem, or for read the full notice.',
    ],
    childAsk: 'You gree, as papa, mama or guardian?',
  ),
};
