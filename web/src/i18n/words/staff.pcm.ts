/** What only the staff console says: every file the patient app does not read. */
export default import.meta.glob(
  [
    "../locales/pcm/*.json",
    "!../locales/pcm/{account,children,common,feedback,findCare,home,landing,legal,myData,people,signIn,signUp,visitPage,visits}.json",
  ],
  { eager: true, import: "default" },
);
