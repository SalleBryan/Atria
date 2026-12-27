/** What only the staff console says: every file the patient app does not read. */
export default import.meta.glob(
  [
    "../locales/fr/*.json",
    "!../locales/fr/{account,children,common,findCare,home,landing,legal,people,signIn,signUp,visitPage,visits}.json",
  ],
  { eager: true, import: "default" },
);
